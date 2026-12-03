import { describe, expect, it } from 'vitest';
import { Bm25Index } from '../src/rag/bm25.ts';

describe('Bm25Index', () => {
  const texts = ['laptop refresh laptop', 'vpn access', 'laptop return'];
  const index = new Bm25Index(texts, { k1: 1.2, b: 0.75 });

  it('uses the BM25 idf ln(1 + (N - df + 0.5) / (df + 0.5))', () => {
    expect(index.idf('laptop')).toBeCloseTo(Math.log(1 + 1.5 / 2.5), 10); // df = 2
    expect(index.idf('vpn')).toBeCloseTo(Math.log(1 + 2.5 / 1.5), 10); // df = 1
    expect(index.idf('missing')).toBeCloseTo(Math.log(1 + 3.5 / 0.5), 10);
  });

  it('matches a hand-computed score', () => {
    // doc 0: tf(laptop)=2, len=3, avg len = 7/3
    const idf = Math.log(1 + 1.5 / 2.5);
    const norm = 1 - 0.75 + 0.75 * (3 / (7 / 3));
    const expected = idf * ((2 * 2.2) / (2 + 1.2 * norm));
    expect(index.scores('laptop')[0]).toBeCloseTo(expected, 10);
  });

  it('scores 0 for documents without query terms and ranks rarer matches higher', () => {
    const s = index.scores('vpn laptop');
    expect(s[1]).toBeGreaterThan(s[2]!); // "vpn" is rarer than "laptop"
    expect(index.scores('printer')).toEqual([0, 0, 0]);
  });
});
