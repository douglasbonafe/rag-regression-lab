import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { ALL_CONFIGS, BASELINE } from '../rag/configs.ts';
import { RagPipeline } from '../rag/pipeline.ts';
import { compareRuns } from '../eval/compare.ts';
import { isolate, VERDICTS } from '../eval/isolate.ts';
import { loadLabData, runEval } from '../eval/run.ts';
import { parseArgs } from './args.ts';

// Usage: npm run isolate -- [--questions data/questions.json] [--out out/isolate.md]
// For every config: how many answerable questions fail because of retrieval and how many
// because of generation, decided by re-running the generator on an oracle context.
const { flags } = parseArgs(process.argv.slice(2));
const questionsPath = flags.questions ?? 'data/questions.json';
const out = flags.out ?? 'out/isolate.md';
const data = loadLabData('data', questionsPath);
const baselineRun = await runEval(new RagPipeline(BASELINE, data.docs), data);

const lines = [
  `# Retrieval vs generation, by substitution (${questionsPath})`,
  '',
  `${data.dataset.questions.length} questions, ${data.dataset.questions.filter((q) => !q.expectAbstain).length} answerable. Refusal questions are scored by the layer checks only.`,
  '',
  `| Config | ${VERDICTS.join(' | ')} | Layer-order root cause |`,
  `|---|${VERDICTS.map(() => '---:').join('|')}|---|`,
];
for (const config of ALL_CONFIGS) {
  const pipeline = new RagPipeline(config, data.docs);
  const iso = await isolate(pipeline, data, BASELINE.retriever.chunking);
  const cmp = config.name === BASELINE.name ? null : compareRuns(baselineRun, await runEval(pipeline, data));
  const rootCause = cmp ? `${cmp.primaryLayer ?? 'none'} (${cmp.regressions.length} regressed)` : 'reference';
  lines.push(`| ${config.name} | ${VERDICTS.map((v) => iso.counts[v]).join(' | ')} | ${rootCause} |`);
}
const md = lines.join('\n');
mkdirSync('out', { recursive: true });
writeFileSync(out, md + '\n');
console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
console.log(`\nwrote ${out}`);
