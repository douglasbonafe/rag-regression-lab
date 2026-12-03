import { describe, expect, it } from 'vitest';
import { fixedWindowChunks, paragraphChunks } from '../src/rag/chunker.ts';
import { doc } from './helpers.ts';

const d = doc({
  id: 'p',
  body: '# Title\n\nOne two three. Four five six seven.\n\nEight nine. Ten eleven twelve thirteen fourteen.',
});

describe('paragraphChunks', () => {
  it('drops headings and keeps one chunk per short paragraph', () => {
    expect(paragraphChunks(d, 50).map((c) => c.text)).toEqual([
      'One two three. Four five six seven.',
      'Eight nine. Ten eleven twelve thirteen fourteen.',
    ]);
  });
  it('splits long paragraphs on sentence boundaries, never mid-sentence', () => {
    const chunks = paragraphChunks(d, 4);
    expect(chunks.map((c) => c.text)).toEqual([
      'One two three.',
      'Four five six seven.',
      'Eight nine.',
      'Ten eleven twelve thirteen fourteen.',
    ]);
    expect(chunks.map((c) => c.id)).toEqual(['p#0', 'p#1', 'p#2', 'p#3']);
    expect(new Set(chunks.map((c) => c.docId))).toEqual(new Set(['p']));
  });
  it('keeps sentences together when they fill maxWords exactly', () => {
    // 3 + 4 words = 7: fits in one chunk of maxWords 7, but not of maxWords 6.
    expect(paragraphChunks(d, 7)[0]!.text).toBe('One two three. Four five six seven.');
    expect(paragraphChunks(d, 6)[0]!.text).toBe('One two three.');
  });
});

describe('fixedWindowChunks', () => {
  it('cuts the body into N-word windows across sentence boundaries', () => {
    const chunks = fixedWindowChunks(d, 5);
    expect(chunks.map((c) => c.text)).toEqual([
      'One two three. Four five',
      'six seven. Eight nine. Ten',
      'eleven twelve thirteen fourteen.',
    ]);
  });
});
