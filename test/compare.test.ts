import { describe, expect, it } from 'vitest';
import { compareRuns } from '../src/eval/compare.ts';
import { LAYERS, type Layer, type LayerResult } from '../src/eval/layers.ts';
import { summarize, type QuestionResult, type RunResult } from '../src/eval/run.ts';

function q(id: string, failing: Layer[] = []): QuestionResult {
  const layers = Object.fromEntries(
    LAYERS.map((l) => [l, { pass: !failing.includes(l), reasons: failing.includes(l) ? [`${l} broke`] : [] }]),
  ) as Record<Layer, LayerResult>;
  return {
    id, user: 'u', question: id, asOf: '2026-06-01', answer: '', retrieved: [], layers,
    metrics: { recallAtK: 1, reciprocalRank: 1, evidenceRecall: 1, claims: 1, groundedClaims: 1, citations: 1, supportedCitations: 1, accessViolations: 0, staleChunks: 0 },
  };
}
const runOf = (name: string, questions: QuestionResult[], fingerprint = 'f'): RunResult => ({
  config: name, description: '', generator: 'extractive', inputFingerprint: fingerprint, summary: summarize(questions), questions,
});

describe('compareRuns', () => {
  it('blames the earliest newly failing layer and lists the downstream ones', () => {
    const c = compareRuns(runOf('b', [q('a')]), runOf('c', [q('a', ['generation', 'freshness', 'citations'])]));
    expect(c.regressions).toHaveLength(1);
    expect(c.regressions[0]).toMatchObject({ id: 'a', layer: 'freshness', newlyFailing: ['freshness', 'generation', 'citations'] });
    expect(c.regressions[0]!.reasons).toEqual(['freshness broke']);
    expect(c.primaryLayer).toBe('freshness');
  });

  it('ranks access before freshness and freshness before retrieval', () => {
    const c = compareRuns(runOf('b', [q('a'), q('b')]), runOf('c', [q('a', ['retrieval', 'freshness', 'access']), q('b', ['retrieval', 'freshness'])]));
    expect(c.regressions.map((r) => r.layer)).toEqual(['access', 'freshness']);
  });

  it('ignores layers that already failed in the baseline', () => {
    const c = compareRuns(runOf('b', [q('a', ['retrieval'])]), runOf('c', [q('a', ['retrieval', 'citations'])]));
    expect(c.regressions[0]!.layer).toBe('citations');
    expect(compareRuns(runOf('b', [q('a', ['retrieval'])]), runOf('c', [q('a', ['retrieval'])])).regressions).toEqual([]);
  });

  it('picks the layer with most regressions as primary, earlier layer on ties', () => {
    const base = runOf('b', ['1', '2', '3', '4'].map((id) => q(id)));
    const cand = runOf('c', [q('1', ['citations']), q('2', ['citations']), q('3', ['access']), q('4')]);
    const c = compareRuns(base, cand);
    expect(c.byLayer).toMatchObject({ citations: 2, access: 1, retrieval: 0 });
    expect(c.primaryLayer).toBe('citations');
    const tie = compareRuns(base, runOf('c', [q('1', ['citations']), q('2', ['retrieval']), q('3'), q('4')]));
    expect(tie.primaryLayer).toBe('retrieval');
  });

  it('reports improvements, missing questions, changed inputs and no primary layer when clean', () => {
    const c = compareRuns(runOf('b', [q('a', ['generation']), q('gone')]), runOf('c', [q('a'), q('new')], 'g'));
    expect(c.regressions).toEqual([]);
    expect(c.primaryLayer).toBeNull();
    expect(c.improvements).toEqual([{ id: 'a', layers: ['generation'] }]);
    expect(c.missingQuestions.sort()).toEqual(['gone', 'new']);
    expect(c.inputsChanged).toBe(true);
  });

  it('marks a drop in a higher-is-better metric and a rise in violations as worse', () => {
    const worse = q('a');
    worse.metrics = { ...worse.metrics, recallAtK: 0.5, accessViolations: 3 };
    const deltas = compareRuns(runOf('b', [q('a')]), runOf('c', [worse])).metricDeltas;
    expect(deltas.find((d) => d.metric === 'recallAtK')).toMatchObject({ baseline: 1, candidate: 0.5, delta: -0.5, worse: true });
    expect(deltas.find((d) => d.metric === 'accessViolations')).toMatchObject({ delta: 3, worse: true });
    expect(deltas.find((d) => d.metric === 'mrr')).toMatchObject({ delta: 0, worse: false });
  });
});
