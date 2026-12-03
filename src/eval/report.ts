import { LAYERS } from './layers.ts';
import type { Comparison } from './compare.ts';

export function renderComparison(c: Comparison, maxExamples = 5): string {
  const lines: string[] = [];
  lines.push(`## ${c.candidate} vs ${c.baseline}`, '');
  if (c.inputsChanged) lines.push('> Note: corpus, users or questions differ between the two runs.', '');
  if (c.missingQuestions.length > 0) lines.push(`> Questions present in only one run: ${c.missingQuestions.join(', ')}`, '');
  if (c.regressions.length === 0) {
    lines.push('**No regressions.**', '');
  } else {
    lines.push(
      `**${c.regressions.length} question(s) regressed. Root-cause layer: \`${c.primaryLayer}\`.**`,
      '',
      '| Layer | Regressions attributed |',
      '|---|---|',
      ...LAYERS.map((l) => `| ${l} | ${c.byLayer[l]} |`),
      '',
    );
  }
  lines.push('| Metric | Baseline | Candidate | Delta |', '|---|---|---|---|');
  for (const m of c.metricDeltas) {
    const flag = m.worse ? ' (worse)' : '';
    lines.push(`| ${m.metric} | ${m.baseline} | ${m.candidate} | ${m.delta > 0 ? '+' : ''}${m.delta}${flag} |`);
  }
  lines.push('');
  if (c.regressions.length > 0) {
    lines.push(`### Examples (first ${Math.min(maxExamples, c.regressions.length)})`, '');
    for (const r of c.regressions.slice(0, maxExamples)) {
      lines.push(`- **${r.id}** (${r.user}) "${r.question}" -> \`${r.layer}\``);
      if (r.newlyFailing.length > 1) lines.push(`  - also failing downstream: ${r.newlyFailing.slice(1).join(', ')}`);
      for (const reason of r.reasons.slice(0, 3)) lines.push(`  - ${reason}`);
      lines.push(`  - answer: ${r.candidateAnswer}`);
    }
    lines.push('');
  }
  if (c.improvements.length > 0) {
    lines.push(`Improved: ${c.improvements.map((i) => `${i.id} (${i.layers.join(', ')})`).join('; ')}`, '');
  }
  return lines.join('\n');
}
