import type { PolicyDoc } from './corpus.ts';
import { splitSentences } from './text.ts';

export interface Chunk {
  /** `${docId}#${n}`, also the citation key. */
  id: string;
  docId: string;
  text: string;
}

export type ChunkingConfig =
  | { strategy: 'paragraph'; maxWords: number }
  | { strategy: 'fixed-window'; windowWords: number };

/** Body paragraphs without markdown headings. */
function paragraphs(doc: PolicyDoc): string[] {
  return doc.body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !p.startsWith('#'))
    .map((p) => p.replace(/\s+/g, ' '));
}

const wordCount = (s: string) => s.split(' ').filter(Boolean).length;

/**
 * One chunk per paragraph; a paragraph longer than maxWords is split on sentence
 * boundaries, so a sentence is never cut in half.
 */
export function paragraphChunks(doc: PolicyDoc, maxWords: number): Chunk[] {
  const texts: string[] = [];
  for (const para of paragraphs(doc)) {
    let current: string[] = [];
    let words = 0;
    for (const sentence of splitSentences(para)) {
      const n = wordCount(sentence);
      if (current.length > 0 && words + n > maxWords) {
        texts.push(current.join(' '));
        current = [];
        words = 0;
      }
      current.push(sentence);
      words += n;
    }
    if (current.length > 0) texts.push(current.join(' '));
  }
  return texts.map((text, n) => ({ id: `${doc.id}#${n}`, docId: doc.id, text }));
}

/** Fixed windows of N words over the whole body, ignoring sentence and paragraph boundaries. */
export function fixedWindowChunks(doc: PolicyDoc, windowWords: number): Chunk[] {
  const words = paragraphs(doc).join(' ').split(' ').filter(Boolean);
  const out: Chunk[] = [];
  for (let i = 0; i < words.length; i += windowWords) {
    out.push({ id: `${doc.id}#${out.length}`, docId: doc.id, text: words.slice(i, i + windowWords).join(' ') });
  }
  return out;
}

export function chunkDoc(doc: PolicyDoc, cfg: ChunkingConfig): Chunk[] {
  return cfg.strategy === 'paragraph' ? paragraphChunks(doc, cfg.maxWords) : fixedWindowChunks(doc, cfg.windowWords);
}
