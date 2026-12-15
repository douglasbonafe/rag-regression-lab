import { chunkDoc, type ChunkingConfig } from '../rag/chunker.ts';
import { canRead, type PolicyDoc, type User } from '../rag/corpus.ts';
import type { RagPipeline } from '../rag/pipeline.ts';
import type { RetrievedChunk } from '../rag/retriever.ts';
import { normalize } from '../rag/text.ts';
import type { EvalQuestion } from './dataset.ts';
import { docsInForce, evaluateQuestion, type GroundTruth } from './layers.ts';
import type { LabData } from './run.ts';

/**
 * Where an answerable question went wrong, decided by substitution rather than by layer order:
 * the generator is run a second time on an oracle context (the gold evidence, chunked the same
 * way), so "would a perfect retriever have fixed this?" is measured instead of inferred.
 *
 * - ok:         the answer is right and the context was right.
 * - lucky:      the answer is right although the context failed a check (stale, leaked or missing evidence).
 * - retrieval:  the answer is wrong, and the same generator gets it right on the oracle context.
 * - chunking:   the answer is wrong, the oracle context does not help, but the same oracle evidence cut
 *               with the reference chunking does: the chunker, not the ranker or the generator, is the cause.
 * - generation: the answer is wrong, the context was right, and no oracle context helps.
 * - both:       the answer is wrong, the context was wrong, and no oracle context helps.
 */
export const VERDICTS = ['ok', 'lucky', 'retrieval', 'chunking', 'generation', 'both'] as const;
export type Verdict = (typeof VERDICTS)[number];

export interface IsolatedQuestion {
  id: string;
  verdict: Verdict;
  contextOk: boolean;
  answerOk: boolean;
  oracleAnswerOk: boolean;
  referenceOracleAnswerOk: boolean;
  answer: string;
  oracleAnswer: string;
  oracleChunks: string[];
}

export interface IsolationRun {
  config: string;
  answerable: number;
  counts: Record<Verdict, number>;
  questions: IsolatedQuestion[];
}

/**
 * Gold evidence for a question: chunks (with the pipeline's own chunking) of the documents that are
 * in force on `asOf`, readable by the user and in a relevant family, keeping the chunks that contain
 * an expected fact. If chunking cut every fact in half, all chunks of those documents are used.
 */
export function oracleContext(
  q: EvalQuestion,
  asOf: string,
  user: User,
  docs: PolicyDoc[],
  chunking: ChunkingConfig,
): RetrievedChunk[] {
  const inForce = docsInForce(docs, asOf);
  const gold = docs.filter(
    (d) => inForce.has(d.id) && canRead(user, d) && (q.relevantFamilies ?? []).includes(d.family),
  );
  const chunks = gold.flatMap((d) =>
    chunkDoc(d, chunking).map((c) => ({
      ...c,
      family: d.family,
      version: d.version,
      effective: d.effective,
      acl: d.acl,
      title: d.title,
      score: 1,
      rank: 0,
    })),
  );
  const facts = (q.expectedFacts ?? []).map(normalize);
  const withFacts = chunks.filter((c) => facts.some((f) => normalize(c.text).includes(f)));
  return (withFacts.length > 0 ? withFacts : chunks).map((c, i) => ({ ...c, rank: i + 1 }));
}

export function verdictOf(
  contextOk: boolean,
  answerOk: boolean,
  oracleAnswerOk: boolean,
  referenceOracleAnswerOk = oracleAnswerOk,
): Verdict {
  if (answerOk) return contextOk ? 'ok' : 'lucky';
  if (oracleAnswerOk) return 'retrieval';
  if (referenceOracleAnswerOk) return 'chunking';
  return contextOk ? 'generation' : 'both';
}

/**
 * @param referenceChunking chunking known to work (the shipped one). The oracle is evaluated a
 *        second time with it, which separates a chunker defect from a generator defect.
 */
export async function isolate(
  pipeline: RagPipeline,
  data: LabData,
  referenceChunking: ChunkingConfig = pipeline.config.retriever.chunking,
): Promise<IsolationRun> {
  const truth: GroundTruth = {
    docs: new Map(data.docs.map((d) => [d.id, d])),
    users: new Map(data.users.map((u) => [u.id, u])),
  };
  const counts = Object.fromEntries(VERDICTS.map((v) => [v, 0])) as Record<Verdict, number>;
  const questions: IsolatedQuestion[] = [];
  for (const q of data.dataset.questions) {
    if (q.expectAbstain) continue;
    const user = truth.users.get(q.user);
    if (!user) throw new Error(`${q.id}: unknown user ${q.user}`);
    const asOf = q.asOf ?? data.dataset.defaultAsOf;

    const live = await pipeline.ask(q.question, user, asOf);
    const liveEval = evaluateQuestion(q, asOf, live, truth).layers;

    const oracle = oracleContext(q, asOf, user, data.docs, pipeline.config.retriever.chunking);
    const oracleAnswer = await pipeline.generator.generate(q.question, oracle);
    const oracleEval = evaluateQuestion(q, asOf, { retrieved: oracle, answer: oracleAnswer }, truth).layers;

    let referenceOracleAnswerOk = oracleEval.generation.pass;
    if (JSON.stringify(referenceChunking) !== JSON.stringify(pipeline.config.retriever.chunking)) {
      const ref = oracleContext(q, asOf, user, data.docs, referenceChunking);
      const refAnswer = await pipeline.generator.generate(q.question, ref);
      referenceOracleAnswerOk = evaluateQuestion(q, asOf, { retrieved: ref, answer: refAnswer }, truth).layers.generation.pass;
    }

    const contextOk = liveEval.access.pass && liveEval.freshness.pass && liveEval.retrieval.pass;
    const answerOk = liveEval.generation.pass;
    const oracleAnswerOk = oracleEval.generation.pass;
    const verdict = verdictOf(contextOk, answerOk, oracleAnswerOk, referenceOracleAnswerOk);
    counts[verdict]++;
    questions.push({
      id: q.id,
      verdict,
      contextOk,
      answerOk,
      oracleAnswerOk,
      referenceOracleAnswerOk,
      answer: live.answer,
      oracleAnswer,
      oracleChunks: oracle.map((c) => c.id),
    });
  }
  return { config: pipeline.config.name, answerable: questions.length, counts, questions };
}
