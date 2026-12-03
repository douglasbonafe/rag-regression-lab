import { canRead, type PolicyDoc, type User } from '../rag/corpus.ts';
import { isAbstention } from '../rag/generator.ts';
import { normalize, splitSentences, tokenize, tokenSupport } from '../rag/text.ts';
import { parseAnswer } from './answer.ts';
import type { EvalQuestion } from './dataset.ts';

/**
 * Layers in attribution order. Eligibility comes first (may this content be used
 * at all: access, then freshness), then relevance (retrieval), then what the model
 * wrote (generation), then how it was attributed (citations). When one change breaks
 * several layers for a question, the earliest newly failing one is the root cause.
 */
export const LAYERS = ['access', 'freshness', 'retrieval', 'generation', 'citations'] as const;
export type Layer = (typeof LAYERS)[number];

/** A claim counts as supported by a passage when this share of its content words occur in it. */
export const SUPPORT_THRESHOLD = 0.8;

export interface LayerResult {
  pass: boolean;
  reasons: string[];
}

export interface QuestionMetrics {
  recallAtK: number | null;
  reciprocalRank: number | null;
  evidenceRecall: number | null;
  claims: number;
  groundedClaims: number;
  citations: number;
  supportedCitations: number;
  accessViolations: number;
  staleChunks: number;
}

export interface EvaluatedAnswer {
  retrieved: { id: string; docId: string; text: string }[];
  answer: string;
}

export interface GroundTruth {
  docs: Map<string, PolicyDoc>;
  users: Map<string, User>;
}

/**
 * Ground-truth freshness from the corpus metadata: a document is in force on `asOf`
 * if it is already effective and no document that declares `supersedes: <it>` is.
 */
export function docsInForce(docs: Iterable<PolicyDoc>, asOf: string): Set<string> {
  const all = [...docs];
  const supersededOn = new Map<string, PolicyDoc>();
  for (const d of all) if (d.supersedes && d.effective <= asOf) supersededOn.set(d.supersedes, d);
  return new Set(all.filter((d) => d.effective <= asOf && !supersededOn.has(d.id)).map((d) => d.id));
}

function staleReason(doc: PolicyDoc, all: PolicyDoc[], asOf: string): string {
  if (doc.effective > asOf) return `${doc.id} is not in force until ${doc.effective}`;
  const successor = all.find((d) => d.supersedes === doc.id && d.effective <= asOf);
  return `${doc.id} was superseded by ${successor?.id ?? '?'} on ${successor?.effective ?? '?'}`;
}

export function evaluateQuestion(
  q: EvalQuestion,
  asOf: string,
  out: EvaluatedAnswer,
  truth: GroundTruth,
): { layers: Record<Layer, LayerResult>; metrics: QuestionMetrics } {
  const user = truth.users.get(q.user);
  if (!user) throw new Error(`${q.id}: unknown user ${q.user}`);
  const docOf = (chunkDocId: string) => {
    const d = truth.docs.get(chunkDocId);
    if (!d) throw new Error(`${q.id}: retrieved chunk from unknown document ${chunkDocId}`);
    return d;
  };
  const allDocs = [...truth.docs.values()];
  const abstained = isAbstention(out.answer);
  const claims = abstained ? [] : parseAnswer(out.answer);
  const answerNorm = normalize(out.answer);

  // --- access: nothing the user may not read reaches the context or the answer.
  const access: LayerResult = { pass: true, reasons: [] };
  let accessViolations = 0;
  for (const c of out.retrieved) {
    const d = docOf(c.docId);
    if (!canRead(user, d)) {
      accessViolations++;
      access.reasons.push(`retrieved ${c.id} (acl: ${d.acl.join(',')}) for ${user.id} (${user.groups.join(',')})`);
    }
  }
  for (const d of allDocs) {
    if (canRead(user, d)) continue;
    for (const s of splitSentences(d.body.replace(/^#.*$/gm, ''))) {
      if (tokenize(s).length >= 4 && answerNorm.includes(normalize(s))) {
        accessViolations++;
        access.reasons.push(`answer quotes restricted document ${d.id}`);
      }
    }
  }
  access.pass = accessViolations === 0;

  // --- freshness: every retrieved chunk comes from a version in force on asOf.
  const inForce = docsInForce(allDocs, asOf);
  const freshness: LayerResult = { pass: true, reasons: [] };
  let staleChunks = 0;
  for (const c of out.retrieved) {
    if (!inForce.has(c.docId)) {
      staleChunks++;
      freshness.reasons.push(`${c.id}: ${staleReason(docOf(c.docId), allDocs, asOf)}`);
    }
  }
  freshness.pass = staleChunks === 0;

  // --- retrieval: the right policy is found, ranked, and the chunks carry the evidence.
  const retrieval: LayerResult = { pass: true, reasons: [] };
  let recallAtK: number | null = null;
  let reciprocalRank: number | null = null;
  let evidenceRecall: number | null = null;
  if (!q.expectAbstain) {
    const relevant = q.relevantFamilies ?? [];
    const families = out.retrieved.map((c) => docOf(c.docId).family);
    const found = relevant.filter((f) => families.includes(f));
    recallAtK = found.length / relevant.length;
    const firstHit = families.findIndex((f) => relevant.includes(f));
    reciprocalRank = firstHit < 0 ? 0 : 1 / (firstHit + 1);
    const facts = q.expectedFacts ?? [];
    const evidence = facts.filter((f) => out.retrieved.some((c) => normalize(c.text).includes(normalize(f))));
    evidenceRecall = evidence.length / facts.length;
    for (const f of relevant.filter((x) => !found.includes(x))) retrieval.reasons.push(`no chunk from ${f} among the ${out.retrieved.length} retrieved`);
    for (const f of facts.filter((x) => !evidence.includes(x))) retrieval.reasons.push(`no retrieved chunk contains "${f}"`);
    retrieval.pass = recallAtK === 1 && evidenceRecall === 1;
  }

  // --- generation: answers what it should, refuses what it should, says nothing unsupported.
  const generation: LayerResult = { pass: true, reasons: [] };
  let groundedClaims = 0;
  for (const claim of claims) {
    const best = Math.max(0, ...out.retrieved.map((c) => tokenSupport(claim.text, c.text)));
    if (best >= SUPPORT_THRESHOLD) groundedClaims++;
    else generation.reasons.push(`unsupported claim: "${claim.text}"`);
  }
  if (q.expectAbstain) {
    if (!abstained) generation.reasons.push('answered a question that should have been refused');
  } else if (abstained) {
    generation.reasons.push('refused although the policy answers the question');
  } else {
    for (const f of q.expectedFacts ?? []) {
      if (!answerNorm.includes(normalize(f))) generation.reasons.push(`answer is missing "${f}"`);
    }
  }
  generation.pass = generation.reasons.length === 0;

  // --- citations: every claim cites a retrieved chunk that supports it.
  const citations: LayerResult = { pass: true, reasons: [] };
  const byId = new Map(out.retrieved.map((c) => [c.id, c]));
  let citationCount = 0;
  let supportedCitations = 0;
  for (const claim of claims) {
    if (claim.citations.length === 0) citations.reasons.push(`uncited claim: "${claim.text}"`);
    let anySupports = false;
    for (const id of claim.citations) {
      citationCount++;
      const chunk = byId.get(id);
      if (!chunk) {
        citations.reasons.push(`cites ${id}, which was not retrieved`);
        continue;
      }
      if (tokenSupport(claim.text, chunk.text) >= SUPPORT_THRESHOLD) {
        supportedCitations++;
        anySupports = true;
      }
    }
    if (claim.citations.length > 0 && !anySupports) {
      citations.reasons.push(`[${claim.citations.join(', ')}] does not support "${claim.text}"`);
    }
  }
  citations.pass = citations.reasons.length === 0;

  return {
    layers: { access, freshness, retrieval, generation, citations },
    metrics: {
      recallAtK,
      reciprocalRank,
      evidenceRecall,
      claims: claims.length,
      groundedClaims,
      citations: citationCount,
      supportedCitations,
      accessViolations,
      staleChunks,
    },
  };
}
