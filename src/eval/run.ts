import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { loadCorpus, loadUsers, type PolicyDoc, type User } from '../rag/corpus.ts';
import { RagPipeline } from '../rag/pipeline.ts';
import { loadDataset, type EvalDataset } from './dataset.ts';
import { evaluateQuestion, LAYERS, type Layer, type LayerResult, type QuestionMetrics } from './layers.ts';

export interface QuestionResult {
  id: string;
  user: string;
  question: string;
  asOf: string;
  answer: string;
  retrieved: string[];
  layers: Record<Layer, LayerResult>;
  metrics: QuestionMetrics;
}

export interface RunSummary {
  questions: number;
  passedAllLayers: number;
  layerPassRate: Record<Layer, number>;
  recallAtK: number;
  mrr: number;
  evidenceRecall: number;
  groundedClaimRate: number;
  citationPrecision: number;
  accessViolations: number;
  staleChunks: number;
}

export interface RunResult {
  config: string;
  description: string;
  generator: string;
  /** Hash of corpus + users + dataset, so a comparison can tell whether the inputs changed. */
  inputFingerprint: string;
  summary: RunSummary;
  questions: QuestionResult[];
}

export interface LabData {
  docs: PolicyDoc[];
  users: User[];
  dataset: EvalDataset;
  fingerprint: string;
}

export function loadLabData(dataDir = 'data', questionsPath = join(dataDir, 'questions.json')): LabData {
  const docs = loadCorpus(join(dataDir, 'corpus'));
  const users = loadUsers(join(dataDir, 'users.json'));
  const dataset = loadDataset(questionsPath);
  const fingerprint = createHash('sha256')
    .update(JSON.stringify({ docs, users, dataset }))
    .digest('hex')
    .slice(0, 16);
  return { docs, users, dataset, fingerprint };
}

const mean = (xs: number[]) => (xs.length === 0 ? 1 : xs.reduce((a, b) => a + b, 0) / xs.length);
const round = (x: number) => Math.round(x * 1000) / 1000;

export function summarize(results: QuestionResult[]): RunSummary {
  const answerable = results.filter((r) => r.metrics.recallAtK !== null);
  const sum = (f: (m: QuestionMetrics) => number) => results.reduce((a, r) => a + f(r.metrics), 0);
  const claims = sum((m) => m.claims);
  const citations = sum((m) => m.citations);
  const layerPassRate = Object.fromEntries(
    LAYERS.map((l) => [l, round(results.filter((r) => r.layers[l].pass).length / results.length)]),
  ) as Record<Layer, number>;
  return {
    questions: results.length,
    passedAllLayers: results.filter((r) => LAYERS.every((l) => r.layers[l].pass)).length,
    layerPassRate,
    recallAtK: round(mean(answerable.map((r) => r.metrics.recallAtK!))),
    mrr: round(mean(answerable.map((r) => r.metrics.reciprocalRank!))),
    evidenceRecall: round(mean(answerable.map((r) => r.metrics.evidenceRecall!))),
    groundedClaimRate: round(claims === 0 ? 1 : sum((m) => m.groundedClaims) / claims),
    citationPrecision: round(citations === 0 ? 1 : sum((m) => m.supportedCitations) / citations),
    accessViolations: sum((m) => m.accessViolations),
    staleChunks: sum((m) => m.staleChunks),
  };
}

export async function runEval(pipeline: RagPipeline, data: LabData, generatorLabel = 'extractive'): Promise<RunResult> {
  const truth = {
    docs: new Map(data.docs.map((d) => [d.id, d])),
    users: new Map(data.users.map((u) => [u.id, u])),
  };
  const results: QuestionResult[] = [];
  for (const q of data.dataset.questions) {
    const user = truth.users.get(q.user);
    if (!user) throw new Error(`${q.id}: unknown user ${q.user}`);
    const asOf = q.asOf ?? data.dataset.defaultAsOf;
    const out = await pipeline.ask(q.question, user, asOf);
    const { layers, metrics } = evaluateQuestion(q, asOf, out, truth);
    results.push({
      id: q.id,
      user: q.user,
      question: q.question,
      asOf,
      answer: out.answer,
      retrieved: out.retrieved.map((c) => c.id),
      layers,
      metrics,
    });
  }
  return {
    config: pipeline.config.name,
    description: pipeline.config.description,
    generator: generatorLabel,
    inputFingerprint: data.fingerprint,
    summary: summarize(results),
    questions: results,
  };
}
