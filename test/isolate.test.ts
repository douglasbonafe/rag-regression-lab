import { beforeAll, describe, expect, it } from 'vitest';
import { isolate, oracleContext, verdictOf, type IsolationRun } from '../src/eval/isolate.ts';
import { loadLabData, type LabData } from '../src/eval/run.ts';
import { ALL_CONFIGS, BASELINE } from '../src/rag/configs.ts';
import { RagPipeline } from '../src/rag/pipeline.ts';
import { doc, employee } from './helpers.ts';

describe('verdictOf', () => {
  it('decides by substitution, not by which check failed first', () => {
    expect(verdictOf(true, true, true)).toBe('ok');
    expect(verdictOf(false, true, true)).toBe('lucky');
    expect(verdictOf(false, false, true)).toBe('retrieval');
    // Context looked fine by the checks, but the oracle fixes it: still a retrieval problem.
    expect(verdictOf(true, false, true)).toBe('retrieval');
    expect(verdictOf(false, false, false, true)).toBe('chunking');
    expect(verdictOf(true, false, false)).toBe('generation');
    expect(verdictOf(false, false, false)).toBe('both');
  });
});

describe('oracleContext', () => {
  const docs = [
    doc({ id: 'pto', body: 'You get 25 days of vacation.\n\nVacation requests go through the HR portal.' }),
    doc({ id: 'pto-v0', family: 'pto', body: 'You get 20 days of vacation.', effective: '2020-01-01' }),
    doc({ id: 'hr-only', family: 'pto', acl: ['hr'], body: 'HR may grant 2 extra days.' }),
  ];
  const q = { id: 'x', user: 'emp', question: 'How many vacation days?', relevantFamilies: ['pto'], expectedFacts: ['25 days'] };

  it('keeps only in-force, readable chunks that carry an expected fact', () => {
    const fixed = [doc({ ...docs[0]!, id: 'pto', body: docs[0]!.body }), docs[2]!];
    const ctx = oracleContext(q, '2024-06-01', employee, fixed, { strategy: 'paragraph', maxWords: 60 });
    expect(ctx.map((c) => c.id)).toEqual(['pto#0']);
  });

  it('falls back to every chunk of the gold documents when chunking split the fact', () => {
    const ctx = oracleContext(q, '2024-06-01', employee, [docs[0]!], { strategy: 'fixed-window', windowWords: 3 });
    expect(ctx.length).toBeGreaterThan(1);
    expect(ctx.every((c) => c.docId === 'pto')).toBe(true);
  });
});

// Measured on the committed data. If a change moves these numbers, the README and the article must move too.
describe('isolation on the hand-labeled set', () => {
  let data: LabData;
  const runs = new Map<string, IsolationRun>();
  beforeAll(async () => {
    data = loadLabData();
    for (const c of ALL_CONFIGS) runs.set(c.name, await isolate(new RagPipeline(c, data.docs), data, BASELINE.retriever.chunking));
  });

  const expected: Record<string, [number, number, number, number, number, number]> = {
    //                       ok lucky retr chunk gen both
    baseline:               [34, 0, 0, 0, 2, 0],
    'bad-chunking':         [4, 0, 1, 29, 1, 1],
    'stale-index':          [18, 4, 12, 0, 0, 2],
    'acl-filter-dropped':   [21, 13, 0, 0, 0, 2],
    'citation-off-by-one':  [34, 0, 0, 0, 2, 0],
    'prompt-example-leak':  [0, 0, 0, 0, 36, 0],
  };
  for (const [name, counts] of Object.entries(expected)) {
    it(name, () => {
      const r = runs.get(name)!;
      expect(r.answerable).toBe(36);
      expect([r.counts.ok, r.counts.lucky, r.counts.retrieval, r.counts.chunking, r.counts.generation, r.counts.both]).toEqual(counts);
    });
  }

  it('the baseline generation failures are the two documented cases', () => {
    const r = runs.get('baseline')!;
    expect(r.questions.filter((q) => q.verdict === 'generation').map((q) => q.id)).toEqual(['q08', 'q09']);
  });

  it('a dropped ACL filter mostly produces right answers from leaked context, which answer-only scoring misses', () => {
    const r = runs.get('acl-filter-dropped')!;
    const lucky = r.questions.filter((q) => q.verdict === 'lucky');
    expect(lucky.length).toBe(13);
    expect(lucky.every((q) => q.answerOk && !q.contextOk)).toBe(true);
  });
});
