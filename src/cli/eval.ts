import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { configByName } from '../rag/configs.ts';
import { createPipeline } from '../rag/pipeline.ts';
import { LAYERS } from '../eval/layers.ts';
import { loadLabData, runEval } from '../eval/run.ts';
import { parseArgs } from './args.ts';

// Usage: npm run eval -- [--config baseline] [--out out/<config>.json]
const { flags } = parseArgs(process.argv.slice(2));
const config = configByName(flags.config ?? 'baseline');
const out = flags.out ?? `out/${config.name}.json`;
const data = loadLabData();
const generatorLabel = process.env.RAG_GENERATOR === 'llm' ? `llm:${process.env.RAG_LLM_MODEL}` : 'extractive';
const result = await runEval(createPipeline(config, data.docs), data, generatorLabel);

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(result, null, 2) + '\n');

const s = result.summary;
console.log(`${config.name} (${generatorLabel}): ${s.passedAllLayers}/${s.questions} questions pass every layer`);
for (const l of LAYERS) console.log(`  ${l.padEnd(11)} pass rate ${s.layerPassRate[l]}`);
console.log(`  recall@k ${s.recallAtK}  MRR ${s.mrr}  evidence recall ${s.evidenceRecall}`);
console.log(`  grounded claims ${s.groundedClaimRate}  citation precision ${s.citationPrecision}`);
console.log(`  access violations ${s.accessViolations}  stale chunks ${s.staleChunks}`);
console.log(`wrote ${out}`);
