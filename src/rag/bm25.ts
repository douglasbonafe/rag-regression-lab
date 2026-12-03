import { tokenize } from './text.ts';

export interface Bm25Params {
  k1: number;
  b: number;
}

/** Okapi BM25 over an in-memory list of documents (here: chunks). */
export class Bm25Index {
  private readonly termFreqs: Map<string, number>[] = [];
  private readonly lengths: number[] = [];
  private readonly docFreq = new Map<string, number>();
  private readonly avgLength: number;

  constructor(
    texts: string[],
    private readonly params: Bm25Params = { k1: 1.2, b: 0.75 },
  ) {
    for (const text of texts) {
      const tokens = tokenize(text);
      const tf = new Map<string, number>();
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      this.termFreqs.push(tf);
      this.lengths.push(tokens.length);
      for (const t of tf.keys()) this.docFreq.set(t, (this.docFreq.get(t) ?? 0) + 1);
    }
    const total = this.lengths.reduce((a, b) => a + b, 0);
    this.avgLength = texts.length > 0 ? total / texts.length : 0;
  }

  get size(): number {
    return this.lengths.length;
  }

  idf(term: string): number {
    const n = this.size;
    const df = this.docFreq.get(term) ?? 0;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  /** BM25 score of the query against every indexed document, in index order. */
  scores(query: string): number[] {
    const terms = [...new Set(tokenize(query))];
    const { k1, b } = this.params;
    return this.termFreqs.map((tf, i) => {
      const len = this.lengths[i]!;
      let score = 0;
      for (const term of terms) {
        const f = tf.get(term);
        if (!f) continue;
        const norm = this.avgLength > 0 ? len / this.avgLength : 0;
        score += this.idf(term) * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * norm)));
      }
      return score;
    });
  }
}
