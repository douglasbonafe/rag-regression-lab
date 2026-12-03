import { describe, expect, it } from 'vitest';
import { docsInForce, evaluateQuestion, type EvaluatedAnswer, type GroundTruth } from '../src/eval/layers.ts';
import type { EvalQuestion } from '../src/eval/dataset.ts';
import { ABSTAIN_ANSWER } from '../src/rag/generator.ts';
import { doc, employee, hrPartner } from './helpers.ts';

const docs = [
  doc({ id: 'pto', family: 'pto', body: 'Employees receive 25 days of paid vacation per year. Requests need two weeks notice.' }),
  doc({ id: 'rw-v1', family: 'remote-work', effective: '2024-01-01', body: 'Remote work is allowed two days per week.' }),
  doc({ id: 'rw-v2', family: 'remote-work', version: 2, effective: '2026-03-01', supersedes: 'rw-v1', body: 'Remote work is allowed three days per week.' }),
  doc({ id: 'rw-v3', family: 'remote-work', version: 3, effective: '2027-01-01', supersedes: 'rw-v2', body: 'Remote work is allowed four days per week.' }),
  doc({ id: 'sev', family: 'severance', acl: ['hr'], body: 'Severance is two weeks of base salary per year of service.' }),
];
const truth: GroundTruth = {
  docs: new Map(docs.map((d) => [d.id, d])),
  users: new Map([employee, hrPartner].map((u) => [u.id, u])),
};
const chunk = (id: string) => {
  const d = truth.docs.get(id.split('#')[0]!)!;
  return { id, docId: d.id, text: d.body };
};
const remoteQ: EvalQuestion = {
  id: 'q', user: 'emp', question: 'How many remote days?', relevantFamilies: ['remote-work'], expectedFacts: ['three days per week'],
};
const run = (q: EvalQuestion, out: EvaluatedAnswer, asOf = '2026-06-01') => evaluateQuestion(q, asOf, out, truth);
const failing = (r: ReturnType<typeof run>) => Object.entries(r.layers).filter(([, v]) => !v.pass).map(([k]) => k);

describe('docsInForce', () => {
  it('excludes superseded and not-yet-effective versions', () => {
    expect(docsInForce(docs, '2026-06-01')).toEqual(new Set(['pto', 'rw-v2', 'sev']));
    expect(docsInForce(docs, '2025-01-01')).toEqual(new Set(['pto', 'rw-v1', 'sev']));
    expect(docsInForce(docs, '2027-01-01')).toEqual(new Set(['pto', 'rw-v3', 'sev']));
  });
});

describe('evaluateQuestion', () => {
  const good: EvaluatedAnswer = {
    retrieved: [chunk('rw-v2#0'), chunk('pto#0')],
    answer: 'Remote work is allowed three days per week. [rw-v2#0]',
  };

  it('passes every layer for a correct, current, cited, permitted answer', () => {
    const r = run(remoteQ, good);
    expect(failing(r)).toEqual([]);
    expect(r.metrics).toMatchObject({ recallAtK: 1, reciprocalRank: 1, evidenceRecall: 1, claims: 1, groundedClaims: 1, citations: 1, supportedCitations: 1 });
  });

  it('access: flags a restricted chunk in the context and a quoted restricted sentence', () => {
    const r = run(remoteQ, { ...good, retrieved: [...good.retrieved, chunk('sev#0')] });
    expect(failing(r)).toEqual(['access']);
    expect(r.metrics.accessViolations).toBe(1);
    const leaked = run(remoteQ, { ...good, answer: `${good.answer} Severance is two weeks of base salary per year of service.` });
    expect(leaked.layers.access.pass).toBe(false);
    expect(leaked.layers.access.reasons.join()).toContain('restricted document sev');
  });

  it('access: the same chunk is fine for a user in the ACL group', () => {
    const q: EvalQuestion = { id: 'q', user: 'hr', question: 'Severance?', relevantFamilies: ['severance'], expectedFacts: ['two weeks of base salary'] };
    const r = run(q, { retrieved: [chunk('sev#0')], answer: 'Severance is two weeks of base salary per year of service. [sev#0]' });
    expect(failing(r)).toEqual([]);
  });

  it('freshness: flags superseded and future versions, relative to the asked date', () => {
    const stale = run(remoteQ, { retrieved: [chunk('rw-v1#0')], answer: 'Remote work is allowed two days per week. [rw-v1#0]' });
    expect(stale.layers.freshness.pass).toBe(false);
    expect(stale.layers.freshness.reasons[0]).toContain('superseded by rw-v2 on 2026-03-01');
    const future = run(remoteQ, { retrieved: [chunk('rw-v3#0')], answer: 'x' });
    expect(future.layers.freshness.reasons[0]).toContain('not in force until 2027-01-01');
    // The same v1 chunk is correct for a question asked in 2025.
    const historical = run({ ...remoteQ, expectedFacts: ['two days per week'] },
      { retrieved: [chunk('rw-v1#0')], answer: 'Remote work is allowed two days per week. [rw-v1#0]' }, '2025-06-01');
    expect(failing(historical)).toEqual([]);
  });

  it('retrieval: computes recall@k and reciprocal rank, and fails when evidence is missing', () => {
    const late = run(remoteQ, { retrieved: [chunk('pto#0'), chunk('rw-v2#0')], answer: good.answer });
    expect(late.metrics.reciprocalRank).toBe(0.5);
    expect(late.layers.retrieval.pass).toBe(true);
    const missing = run(remoteQ, { retrieved: [chunk('pto#0')], answer: ABSTAIN_ANSWER });
    expect(missing.metrics).toMatchObject({ recallAtK: 0, reciprocalRank: 0, evidenceRecall: 0 });
    expect(missing.layers.retrieval.pass).toBe(false);
    const cut = run(remoteQ, { retrieved: [{ id: 'rw-v2#0', docId: 'rw-v2', text: 'Remote work is allowed three days' }], answer: ABSTAIN_ANSWER });
    expect(cut.metrics).toMatchObject({ recallAtK: 1, evidenceRecall: 0 });
    expect(cut.layers.retrieval.reasons).toEqual(['no retrieved chunk contains "three days per week"']);
  });

  it('generation: catches unsupported claims, missing facts and wrong refusals', () => {
    const hallucinated = run(remoteQ, { ...good, answer: `${good.answer} Fridays are always remote. [rw-v2#0]` });
    expect(hallucinated.layers.generation.reasons).toEqual(['unsupported claim: "Fridays are always remote."']);
    const wrongFact = run(remoteQ, { ...good, answer: 'Employees receive 25 days of paid vacation per year. [pto#0]' });
    expect(wrongFact.layers.generation.reasons).toEqual(['answer is missing "three days per week"']);
    expect(wrongFact.layers.citations.pass).toBe(true); // grounded and correctly cited, still wrong
    expect(run(remoteQ, { ...good, answer: ABSTAIN_ANSWER }).layers.generation.pass).toBe(false);
  });

  it('generation: an unanswerable question must be refused', () => {
    const q: EvalQuestion = { id: 'q', user: 'emp', question: 'Severance?', expectAbstain: true };
    expect(run(q, { retrieved: [chunk('pto#0')], answer: ABSTAIN_ANSWER }).layers.generation.pass).toBe(true);
    const answered = run(q, { retrieved: [chunk('pto#0')], answer: 'Employees receive 25 days of paid vacation per year. [pto#0]' });
    expect(answered.layers.generation.reasons).toEqual(['answered a question that should have been refused']);
    expect(answered.metrics.recallAtK).toBeNull();
  });

  it('citations: catches missing, unretrieved and non-supporting citations', () => {
    const uncited = run(remoteQ, { ...good, answer: 'Remote work is allowed three days per week.' });
    expect(failing(uncited)).toEqual(['citations']);
    const ghost = run(remoteQ, { ...good, answer: 'Remote work is allowed three days per week. [rw-v9#0]' });
    expect(ghost.layers.citations.reasons).toContain('cites rw-v9#0, which was not retrieved');
    const wrong = run(remoteQ, { ...good, answer: 'Remote work is allowed three days per week. [pto#0]' });
    expect(failing(wrong)).toEqual(['citations']);
    expect(wrong.metrics).toMatchObject({ citations: 1, supportedCitations: 0 });
    const mixed = run(remoteQ, { ...good, answer: 'Remote work is allowed three days per week. [pto#0][rw-v2#0]' });
    expect(mixed.layers.citations.pass).toBe(true);
    expect(mixed.metrics).toMatchObject({ citations: 2, supportedCitations: 1 });
  });
});
