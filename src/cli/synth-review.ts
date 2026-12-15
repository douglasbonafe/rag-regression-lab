import { readFileSync, writeFileSync } from 'node:fs';
import { loadDataset } from '../eval/dataset.ts';
import { loadCorpus, loadUsers } from '../rag/corpus.ts';
import { autoReview, CHECKS, toDataset, type Candidate, type HumanReview } from '../synth/review.ts';
import { parseArgs } from './args.ts';

// Usage: npm run synth:review -- [--write data/synth/questions.json]
// Runs the automated checks over data/synth/candidates.json, applies the decisions in
// data/synth/review.json, prints the funnel, and with --write saves the accepted questions.
const { flags } = parseArgs(process.argv.slice(2));
const candidates = (JSON.parse(readFileSync('data/synth/candidates.json', 'utf8')) as { candidates: Candidate[] }).candidates;
const human = JSON.parse(readFileSync('data/synth/review.json', 'utf8')) as HumanReview;
const hand = loadDataset('data/questions.json');
const reviewed = autoReview(candidates, loadCorpus('data/corpus'), loadUsers('data/users.json'), hand);
const dataset = toDataset(reviewed, human, hand.defaultAsOf);

const survivors = reviewed.filter((r) => !r.rejectedBy);
console.log(`# Synthetic set funnel\n`);
console.log(`| Stage | Rejected | Remaining |\n|---|---:|---:|`);
let remaining = candidates.length;
console.log(`| generated | | ${remaining} |`);
for (const check of CHECKS) {
  const n = reviewed.filter((r) => r.rejectedBy === check).length;
  remaining -= n;
  console.log(`| ${check} | ${n} | ${remaining} |`);
}
console.log(`| human review | ${survivors.length - dataset.questions.length} | ${dataset.questions.length} |`);
const leaky = dataset.questions.filter((q) => reviewed.find((r) => `s-${r.task}` === q.id)!.leaky).length;
console.log(`\nAccepted: ${dataset.questions.length}/${candidates.length}. Leaky (every content word of the question is in the source): ${leaky}/${dataset.questions.length}.`);
console.log(`Reviewer: ${human.reviewer}`);
if (flags.write) {
  writeFileSync(flags.write, JSON.stringify(dataset, null, 2) + '\n');
  console.log(`wrote ${flags.write}`);
}
