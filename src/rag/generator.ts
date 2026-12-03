import type { RetrievedChunk } from './retriever.ts';
import { splitSentences, tokenize } from './text.ts';

/** Exact phrase every generator must use when it cannot answer from the retrieved sources. */
export const ABSTAIN_ANSWER = 'I could not find a policy that answers this question in the sources available to you.';

export function isAbstention(answer: string): boolean {
  return answer.trim().startsWith('I could not find a policy');
}

export interface ExtractiveGeneratorConfig {
  kind: 'extractive';
  /** Maximum number of sentences in an answer. */
  maxSentences: number;
  /** A sentence is eligible when it covers at least this share of the question's content terms. */
  minQueryCoverage: number;
  /** ...and at least this share of the best sentence's coverage, which keeps off-topic filler out. */
  minRelativeCoverage: number;
  /**
   * Which retrieved chunk a sentence cites, relative to the chunk it was taken from.
   * 0 is correct; anything else reproduces an index bug in the citation renderer.
   */
  citationOffset: number;
  /** Text appended to every answer by the response template (a template bug when non-empty). */
  templateSuffix: string;
}

export interface Generator {
  generate(question: string, retrieved: RetrievedChunk[]): Promise<string>;
}

interface Candidate {
  sentence: string;
  chunkIndex: number;
  coverage: number;
}

/**
 * Deterministic extractive generator: picks the retrieved sentences that best
 * cover the question's terms and cites the chunk each one came from as [chunk-id].
 */
export class ExtractiveGenerator implements Generator {
  constructor(private readonly cfg: ExtractiveGeneratorConfig) {}

  async generate(question: string, retrieved: RetrievedChunk[]): Promise<string> {
    const qTerms = new Set(tokenize(question));
    if (qTerms.size === 0 || retrieved.length === 0) return ABSTAIN_ANSWER;

    const candidates: Candidate[] = [];
    retrieved.forEach((chunk, chunkIndex) => {
      for (const sentence of splitSentences(chunk.text)) {
        const sTerms = new Set(tokenize(sentence));
        const hits = [...qTerms].filter((t) => sTerms.has(t)).length;
        candidates.push({ sentence, chunkIndex, coverage: hits / qTerms.size });
      }
    });

    const best = Math.max(0, ...candidates.map((c) => c.coverage));
    const floor = Math.max(this.cfg.minQueryCoverage, best * this.cfg.minRelativeCoverage);
    const picked = candidates
      .filter((c) => c.coverage >= floor)
      .sort((a, b) => b.coverage - a.coverage || a.chunkIndex - b.chunkIndex)
      .slice(0, this.cfg.maxSentences);
    if (picked.length === 0) return ABSTAIN_ANSWER;

    const parts = picked.map((c) => {
      const cited = retrieved[(c.chunkIndex + this.cfg.citationOffset) % retrieved.length]!;
      return `${c.sentence} [${cited.id}]`;
    });
    if (this.cfg.templateSuffix) parts.push(this.cfg.templateSuffix);
    return parts.join(' ');
  }
}
