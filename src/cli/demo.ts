import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { BASELINE, INJECTED_REGRESSIONS } from '../rag/configs.ts';
import { RagPipeline } from '../rag/pipeline.ts';
import { compareRuns } from '../eval/compare.ts';
import { renderComparison } from '../eval/report.ts';
import { loadLabData, runEval } from '../eval/run.ts';

// Runs the baseline, injects each known regression, and checks that the report
// blames the layer that was actually broken. Exits 1 on any misattribution.
const data = loadLabData();
const baseline = await runEval(new RagPipeline(BASELINE, data.docs), data);
const sections: string[] = [
  '# RAG regression attribution demo',
  '',
  `Baseline: ${baseline.summary.passedAllLayers}/${baseline.summary.questions} questions pass every layer.`,
  '',
  '| Injected regression | Expected layer | Attributed layer | Regressed questions | Result |',
  '|---|---|---|---|---|',
];
const details: string[] = [];
let failures = 0;
for (const { config, expectedLayer } of INJECTED_REGRESSIONS) {
  const candidate = await runEval(new RagPipeline(config, data.docs), data);
  const c = compareRuns(baseline, candidate);
  const ok = c.primaryLayer === expectedLayer;
  if (!ok) failures++;
  sections.push(
    `| ${config.name} | ${expectedLayer} | ${c.primaryLayer ?? 'none'} | ${c.regressions.length} | ${ok ? 'OK' : 'MISATTRIBUTED'} |`,
  );
  details.push(`_${config.description}_`, '', renderComparison(c, 3));
}
const md = [...sections, '', ...details].join('\n');
mkdirSync('out', { recursive: true });
writeFileSync('out/demo-report.md', md + '\n');
console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
console.log(`\nwrote out/demo-report.md`);
if (failures > 0) {
  console.error(`FAIL: ${failures} injected regression(s) attributed to the wrong layer`);
  process.exit(1);
}
