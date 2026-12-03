import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { compareRuns } from '../src/eval/compare.ts';
import { docsInForce, LAYERS } from '../src/eval/layers.ts';
import { loadLabData, runEval, type LabData, type RunResult } from '../src/eval/run.ts';
import { BASELINE, INJECTED_REGRESSIONS } from '../src/rag/configs.ts';
import { canRead } from '../src/rag/corpus.ts';
import { RagPipeline } from '../src/rag/pipeline.ts';
import { normalize } from '../src/rag/text.ts';

// End-to-end over the real corpus, users and questions in data/.
let data: LabData;
let baseline: RunResult;
beforeAll(async () => {
  data = loadLabData();
  baseline = await runEval(new RagPipeline(BASELINE, data.docs), data);
});

describe('dataset labels', () => {
  it('every expected fact is stated by a readable, in-force document of a relevant family', () => {
    const users = new Map(data.users.map((u) => [u.id, u]));
    for (const q of data.dataset.questions.filter((x) => !x.expectAbstain)) {
      const inForce = docsInForce(data.docs, q.asOf ?? data.dataset.defaultAsOf);
      const sources = data.docs.filter(
        (d) => inForce.has(d.id) && q.relevantFamilies!.includes(d.family) && canRead(users.get(q.user)!, d),
      );
      for (const fact of q.expectedFacts!) {
        expect(sources.some((d) => normalize(d.body).includes(normalize(fact))), `${q.id}: "${fact}"`).toBe(true);
      }
    }
  });
});

describe('baseline pipeline', () => {
  it('never leaks restricted content, never serves stale versions, always cites correctly', () => {
    for (const l of ['access', 'freshness', 'citations'] as const) expect(baseline.summary.layerPassRate[l]).toBe(1);
    expect(baseline.summary.recallAtK).toBe(1);
  });

  it('fails only the two documented generation cases', () => {
    const failing = baseline.questions.filter((q) => LAYERS.some((l) => !q.layers[l].pass));
    expect(failing.map((q) => q.id)).toEqual(['q08', 'q09']);
    // q09 is grounded and correctly cited, yet wrong: generation is checked separately from citations.
    const q09 = failing[1]!;
    expect(q09.layers.citations.pass).toBe(true);
    expect(q09.layers.generation.reasons).toEqual(['answer is missing "no scheduled password rotation"']);
  });

  it('refuses every question the user may not see the answer to', () => {
    const refusals = data.dataset.questions.filter((q) => q.expectAbstain).map((q) => q.id);
    for (const id of refusals) expect(baseline.questions.find((q) => q.id === id)!.layers.generation.pass, id).toBe(true);
  });

  it('matches the committed baseline snapshot', () => {
    const committed = JSON.parse(readFileSync('baselines/baseline.json', 'utf8')) as RunResult;
    expect(committed.inputFingerprint).toBe(data.fingerprint);
    expect(compareRuns(committed, baseline).regressions).toEqual([]);
    expect(baseline.summary).toEqual(committed.summary);
  });
});

describe('injected regressions are attributed to the layer that broke', () => {
  for (const { config, expectedLayer } of INJECTED_REGRESSIONS) {
    it(`${config.name} -> ${expectedLayer}`, async () => {
      const candidate = await runEval(new RagPipeline(config, data.docs), data);
      const c = compareRuns(baseline, candidate);
      expect(c.regressions.length).toBeGreaterThan(5);
      expect(c.primaryLayer).toBe(expectedLayer);
      // The blamed layer must explain the majority of regressions, not just win a plurality.
      expect(c.byLayer[expectedLayer] / c.regressions.length).toBeGreaterThan(0.5);
      // Layers upstream of the broken one must not regress at all.
      for (const l of LAYERS.slice(0, LAYERS.indexOf(expectedLayer))) expect(c.byLayer[l], l).toBe(0);
    });
  }
});
