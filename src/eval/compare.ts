import { LAYERS, type Layer } from './layers.ts';
import type { RunResult, RunSummary } from './run.ts';

export interface QuestionRegression {
  id: string;
  question: string;
  user: string;
  /** Root cause: the earliest layer (in LAYERS order) that passed in baseline and fails now. */
  layer: Layer;
  /** Every layer that newly fails, including downstream effects of the root cause. */
  newlyFailing: Layer[];
  reasons: string[];
  baselineAnswer: string;
  candidateAnswer: string;
}

export interface Comparison {
  baseline: string;
  candidate: string;
  inputsChanged: boolean;
  regressions: QuestionRegression[];
  improvements: { id: string; layers: Layer[] }[];
  byLayer: Record<Layer, number>;
  /** Layer blamed for most regressions (ties go to the earlier layer); null when nothing regressed. */
  primaryLayer: Layer | null;
  metricDeltas: { metric: string; baseline: number; candidate: number; delta: number; worse: boolean }[];
  missingQuestions: string[];
}

const HIGHER_IS_BETTER: (keyof RunSummary)[] = ['recallAtK', 'mrr', 'evidenceRecall', 'groundedClaimRate', 'citationPrecision'];
const LOWER_IS_BETTER: (keyof RunSummary)[] = ['accessViolations', 'staleChunks'];

export function compareRuns(baseline: RunResult, candidate: RunResult): Comparison {
  const base = new Map(baseline.questions.map((q) => [q.id, q]));
  const byLayer = Object.fromEntries(LAYERS.map((l) => [l, 0])) as Record<Layer, number>;
  const regressions: QuestionRegression[] = [];
  const improvements: { id: string; layers: Layer[] }[] = [];
  const missingQuestions: string[] = [];

  for (const cand of candidate.questions) {
    const b = base.get(cand.id);
    if (!b) {
      missingQuestions.push(cand.id);
      continue;
    }
    const newlyFailing = LAYERS.filter((l) => b.layers[l].pass && !cand.layers[l].pass);
    const fixed = LAYERS.filter((l) => !b.layers[l].pass && cand.layers[l].pass);
    if (fixed.length > 0) improvements.push({ id: cand.id, layers: fixed });
    if (newlyFailing.length === 0) continue;
    const layer = newlyFailing[0]!;
    byLayer[layer]++;
    regressions.push({
      id: cand.id,
      question: cand.question,
      user: cand.user,
      layer,
      newlyFailing,
      reasons: cand.layers[layer].reasons,
      baselineAnswer: b.answer,
      candidateAnswer: cand.answer,
    });
  }
  for (const id of base.keys()) if (!candidate.questions.some((q) => q.id === id)) missingQuestions.push(id);

  let primaryLayer: Layer | null = null;
  for (const l of LAYERS) if (byLayer[l] > 0 && (primaryLayer === null || byLayer[l] > byLayer[primaryLayer])) primaryLayer = l;

  const metricDeltas = [...HIGHER_IS_BETTER, ...LOWER_IS_BETTER].map((metric) => {
    const bv = baseline.summary[metric] as number;
    const cv = candidate.summary[metric] as number;
    const delta = Math.round((cv - bv) * 1000) / 1000;
    const worse = HIGHER_IS_BETTER.includes(metric) ? delta < 0 : delta > 0;
    return { metric, baseline: bv, candidate: cv, delta, worse };
  });

  return {
    baseline: baseline.config,
    candidate: candidate.config,
    inputsChanged: baseline.inputFingerprint !== candidate.inputFingerprint,
    regressions,
    improvements,
    byLayer,
    primaryLayer,
    metricDeltas,
    missingQuestions,
  };
}
