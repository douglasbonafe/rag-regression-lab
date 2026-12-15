import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { compareRuns } from '../src/eval/compare.ts';
import { loadDataset } from '../src/eval/dataset.ts';
import { docsInForce } from '../src/eval/layers.ts';
import { loadLabData, runEval } from '../src/eval/run.ts';
import { BASELINE, INJECTED_REGRESSIONS } from '../src/rag/configs.ts';
import { canRead, loadCorpus, loadUsers } from '../src/rag/corpus.ts';
import { RagPipeline } from '../src/rag/pipeline.ts';
import { normalize } from '../src/rag/text.ts';
import { autoReview, jaccard, overlapWithSource, toDataset, type Candidate, type HumanReview } from '../src/synth/review.ts';
import { sampleTasks } from '../src/synth/sample.ts';
import { doc, employee, hrPartner } from './helpers.ts';

describe('sampleTasks', () => {
  it('is reproducible from the seed and matches the committed tasks', () => {
    const docs = loadCorpus('data/corpus');
    const users = loadUsers('data/users.json');
    expect(sampleTasks(docs, users, 60, 7)).toEqual(JSON.parse(readFileSync('data/synth/tasks.json', 'utf8')));
    expect(sampleTasks(docs, users, 10, 8)).not.toEqual(sampleTasks(docs, users, 10, 7));
  });
});

describe('text measures', () => {
  it('jaccard and overlap work on content words', () => {
    expect(jaccard('How long are vouchers valid?', 'How long is a voucher valid?')).toBe(1);
    expect(overlapWithSource('minimum passphrase length', 'Passphrases must be at least 14 characters long.')).toBeCloseTo(1 / 3);
  });
});

describe('autoReview', () => {
  const docs = [
    doc({ id: 'pto', body: 'Employees receive 25 days of paid vacation per year.' }),
    doc({ id: 'pto-v0', family: 'pto-old', body: 'Employees receive 20 days of paid vacation per year.', effective: '2020-01-01' }),
    doc({ id: 'pto-new', family: 'pto-old', supersedes: 'pto-v0', body: 'Employees receive 22 days.', effective: '2023-01-01' }),
    doc({ id: 'bands', acl: ['hr'], body: 'The L4 band is 78,000 EUR.' }),
    doc({ id: 'stipend', body: 'The stipend is 25 days of salary.' }),
  ];
  const users = [employee, hrPartner];
  const hand = { defaultAsOf: '2024-06-01', questions: [{ id: 'h1', user: 'emp', question: 'Is there a stipend?', relevantFamilies: ['stipend'], expectedFacts: ['salary'] }] };
  const c = (task: string, docId: string, question: string, answer: string, user = 'emp'): Candidate => ({ task, docId, user, question, answer });

  it('rejects each defect with the first check it fails', () => {
    const r = autoReview(
      [
        c('a', 'pto', 'How much vacation?', '30 days'),
        c('b', 'pto', 'Do I get 25 days of paid vacation?', '25 days of paid vacation'),
        c('c', 'bands', 'What is the L4 band?', '78,000 EUR'),
        c('d', 'pto-v0', 'How many vacation days?', '20 days'),
        c('e', 'pto', 'How many vacation days?', '25 days'),
        c('f', 'stipend', 'Is there a stipend?', '25 days of salary'),
        c('g', 'bands', 'What is the L4 band?', '78,000 EUR', 'hr'),
      ],
      docs,
      users,
      hand,
    );
    expect(r.map((x) => x.rejectedBy)).toEqual([
      'span-not-in-source',
      'answer-in-question',
      'user-cannot-read-source',
      'source-not-in-force',
      'answer-in-another-policy',
      'duplicate-question',
      null,
    ]);
  });

  it('flags questions that copy the source wording as leaky without rejecting them', () => {
    const [r] = autoReview([c('a', 'bands', 'What is the L4 band?', '78,000 EUR', 'hr')], docs, users, hand);
    expect(r!.rejectedBy).toBeNull();
    expect(r!.leaky).toBe(true);
  });

  it('toDataset refuses a survivor without a human decision', () => {
    const r = autoReview([c('g', 'bands', 'What is the L4 band?', '78,000 EUR', 'hr')], docs, users, hand);
    expect(() => toDataset(r, { reviewer: 't', decisions: {} }, '2024-06-01')).toThrow(/no human decision/);
  });
});

describe('committed synthetic set', () => {
  const docs = loadCorpus('data/corpus');
  const users = loadUsers('data/users.json');
  const hand = loadDataset('data/questions.json');
  const candidates = (JSON.parse(readFileSync('data/synth/candidates.json', 'utf8')) as { candidates: Candidate[] }).candidates;
  const human = JSON.parse(readFileSync('data/synth/review.json', 'utf8')) as HumanReview;
  const reviewed = autoReview(candidates, docs, users, hand);

  it('has the measured funnel', () => {
    const by = (k: string | null) => reviewed.filter((r) => r.rejectedBy === k).length;
    expect(candidates.length).toBe(60);
    expect(by('span-not-in-source')).toBe(0);
    expect(by('answer-in-question')).toBe(1);
    expect(by('user-cannot-read-source')).toBe(16);
    expect(by('source-not-in-force')).toBe(7);
    expect(by('answer-in-another-policy')).toBe(0);
    expect(by('duplicate-question')).toBe(18);
    expect(by(null)).toBe(18);
  });

  it('has a human decision for every survivor and none for rejected candidates', () => {
    const survivors = reviewed.filter((r) => !r.rejectedBy).map((r) => r.task).sort();
    expect(Object.keys(human.decisions).sort()).toEqual(survivors);
  });

  it('questions.json is exactly what the review produces', () => {
    const built = toDataset(reviewed, human, hand.defaultAsOf);
    expect(loadDataset('data/synth/questions.json')).toEqual(built);
    expect(built.questions.length).toBe(16);
  });

  it('every accepted fact is in a readable, in-force document of the labeled family', () => {
    const ds = loadDataset('data/synth/questions.json');
    const inForce = docsInForce(docs, ds.defaultAsOf);
    for (const q of ds.questions) {
      const user = users.find((u) => u.id === q.user)!;
      const sources = docs.filter((d) => inForce.has(d.id) && canRead(user, d) && q.relevantFamilies!.includes(d.family));
      expect(sources.some((d) => normalize(d.body).includes(normalize(q.expectedFacts![0]!))), q.id).toBe(true);
    }
  });
});

describe('the synthetic set blames the same layers as the hand-labeled set', () => {
  const data = loadLabData('data', 'data/synth/questions.json');
  let baselineRun: Awaited<ReturnType<typeof runEval>>;
  beforeAll(async () => {
    baselineRun = await runEval(new RagPipeline(BASELINE, data.docs), data);
  });
  for (const { config, expectedLayer } of INJECTED_REGRESSIONS) {
    it(`${config.name} -> ${expectedLayer}`, async () => {
      const c = compareRuns(baselineRun, await runEval(new RagPipeline(config, data.docs), data));
      expect(c.primaryLayer).toBe(expectedLayer);
    });
  }
});

describe('leakage: synthetic questions borrow the source wording', () => {
  it('6 of 16 accepted questions use only words from their source paragraph', () => {
    const reviewed = autoReview(
      (JSON.parse(readFileSync('data/synth/candidates.json', 'utf8')) as { candidates: Candidate[] }).candidates,
      loadCorpus('data/corpus'),
      loadUsers('data/users.json'),
      loadDataset('data/questions.json'),
    );
    const accepted = new Set(loadDataset('data/synth/questions.json').questions.map((q) => q.id));
    expect(reviewed.filter((r) => accepted.has(`s-${r.task}`) && r.leaky).length).toBe(6);
  });

  it('the same fact passes with the synthetic wording and fails with the human wording', async () => {
    const hand = loadLabData();
    const synth = loadLabData('data', 'data/synth/questions.json');
    const h = await runEval(new RagPipeline(BASELINE, hand.docs), hand);
    const s = await runEval(new RagPipeline(BASELINE, synth.docs), synth);
    // q08 "What is the minimum passphrase length?" vs s-t03 "How long does my passphrase have to be?"
    expect(h.questions.find((q) => q.id === 'q08')!.layers.generation.pass).toBe(false);
    expect(s.questions.find((q) => q.id === 's-t03')!.layers.generation.pass).toBe(true);
  });
});
