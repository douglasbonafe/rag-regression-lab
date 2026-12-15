import type { PolicyDoc, User } from '../rag/corpus.ts';

/** One unit of work for the question writer: a paragraph to write a question about, and who asks it. */
export interface SynthTask {
  task: string;
  docId: string;
  paragraph: number;
  user: string;
  text: string;
}

/** mulberry32: small, seedable, good enough to make the sample reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function bodyParagraphs(doc: PolicyDoc): string[] {
  return doc.body
    .split(/\n\s*\n/)
    .map((p) => p.trim().replace(/\s+/g, ' '))
    .filter((p) => p.length > 0 && !p.startsWith('#'));
}

/**
 * Samples paragraphs from the whole corpus and pairs each with a random user, the way a naive
 * synthetic-data job does: it reads the index, not the rules. Superseded versions, documents the
 * user may not read and paragraphs that repeat another policy all get sampled; the review step
 * has to catch them.
 */
export function sampleTasks(docs: PolicyDoc[], users: User[], n: number, seed: number): SynthTask[] {
  const pool = docs.flatMap((d) => bodyParagraphs(d).map((text, paragraph) => ({ docId: d.id, paragraph, text })));
  const next = rng(seed);
  const picked = new Set<number>();
  const tasks: SynthTask[] = [];
  while (tasks.length < Math.min(n, pool.length)) {
    const i = Math.floor(next() * pool.length);
    if (picked.has(i)) continue;
    picked.add(i);
    const user = users[Math.floor(next() * users.length)]!;
    tasks.push({ task: `t${String(tasks.length + 1).padStart(2, '0')}`, ...pool[i]!, user: user.id });
  }
  return tasks;
}
