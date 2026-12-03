import { readFileSync, writeFileSync } from 'node:fs';
import { compareRuns } from '../eval/compare.ts';
import { renderComparison } from '../eval/report.ts';
import type { RunResult } from '../eval/run.ts';
import { parseArgs } from './args.ts';

// Usage: npm run compare -- <baseline.json> <candidate.json> [--report report.md]
// Exits 1 when the candidate regresses on any question.
const { _, flags } = parseArgs(process.argv.slice(2));
if (_.length !== 2) {
  console.error('usage: npm run compare -- <baseline.json> <candidate.json> [--report report.md]');
  process.exit(2);
}
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as RunResult;
const comparison = compareRuns(read(_[0]!), read(_[1]!));
const md = renderComparison(comparison);
console.log(md);
if (flags.report) writeFileSync(flags.report, md + '\n');
process.exit(comparison.regressions.length > 0 ? 1 : 0);
