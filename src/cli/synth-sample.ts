import { writeFileSync } from 'node:fs';
import { loadCorpus, loadUsers } from '../rag/corpus.ts';
import { sampleTasks } from '../synth/sample.ts';
import { parseArgs } from './args.ts';

// Usage: npm run synth:sample -- [--n 60] [--seed 7] [--out data/synth/tasks.json]
const { flags } = parseArgs(process.argv.slice(2));
const tasks = sampleTasks(loadCorpus('data/corpus'), loadUsers('data/users.json'), Number(flags.n ?? 60), Number(flags.seed ?? 7));
const out = flags.out ?? 'data/synth/tasks.json';
writeFileSync(out, JSON.stringify(tasks, null, 2) + '\n');
console.log(`wrote ${tasks.length} tasks to ${out}`);
