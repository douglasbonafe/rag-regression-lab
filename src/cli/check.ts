import { appendFileSync, readFileSync } from 'node:fs';
import { BASELINE } from '../rag/configs.ts';
import { createPipeline } from '../rag/pipeline.ts';
import { compareRuns } from '../eval/compare.ts';
import { renderComparison } from '../eval/report.ts';
import { loadLabData, runEval, type RunResult } from '../eval/run.ts';

// Regression gate used by CI: evaluate the current pipeline and compare it with the
// committed baselines/baseline.json. Exits 1 on any per-question regression.
const committed = JSON.parse(readFileSync('baselines/baseline.json', 'utf8')) as RunResult;
const data = loadLabData();
const current = await runEval(createPipeline(BASELINE, data.docs), data);
const comparison = compareRuns(committed, { ...current, config: 'current' });
const md = renderComparison(comparison);
console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
if (comparison.regressions.length > 0) {
  console.error(`FAIL: ${comparison.regressions.length} regression(s); root-cause layer ${comparison.primaryLayer}`);
  process.exit(1);
}
console.log(`OK: ${current.summary.passedAllLayers}/${current.summary.questions} questions pass every layer.`);
