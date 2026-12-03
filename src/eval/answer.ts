import { splitSentences } from '../rag/text.ts';

export interface Claim {
  text: string;
  citations: string[];
}

const CITATION_GROUP = /(?:\s*\[[^\]]+\])+/g;

/**
 * Split an answer into claims (sentences) and the chunk ids each one cites.
 * A run of bracketed ids after a sentence belongs to that sentence; a sentence
 * that is not followed by brackets has no citations.
 */
export function parseAnswer(answer: string): Claim[] {
  const claims: Claim[] = [];
  let last = 0;
  for (const m of answer.matchAll(CITATION_GROUP)) {
    const ids = [...m[0].matchAll(/\[([^\]]+)\]/g)].flatMap((x) => x[1]!.split(',').map((s) => s.trim())).filter(Boolean);
    const sentences = splitSentences(answer.slice(last, m.index));
    sentences.forEach((s, i) => claims.push({ text: s, citations: i === sentences.length - 1 ? ids : [] }));
    last = m.index! + m[0].length;
  }
  for (const s of splitSentences(answer.slice(last))) claims.push({ text: s, citations: [] });
  return claims;
}
