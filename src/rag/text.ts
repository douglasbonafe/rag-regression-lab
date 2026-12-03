// Tokenization and text helpers shared by the retriever, the generator and the evaluator.

const STOPWORDS = new Set(
  (
    'a an the and or of to in on for is are be by with at from as it its this that these those can could ' +
    'do does did i my me we you your our what which who whom how when where why there their they will would ' +
    'was were has have had if any all per after before than into about until much many long get got should ' +
    'must may might not no yes so up out over under also just only very more most such same other each'
  ).split(' '),
);

/** Lowercase, keep alphanumerics, drop stopwords, strip a trailing plural "s". */
export function tokenize(text: string): string[] {
  const raw = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return raw.filter((t) => !STOPWORDS.has(t)).map(stem);
}

function stem(t: string): string {
  if (t.length > 4 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  return t;
}

/** Split prose into sentences. The corpus avoids abbreviations with periods, so this stays simple. */
export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Case- and whitespace-insensitive form used for fact and substring matching. */
export function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Share of the sentence's content tokens that also occur in the passage.
 * 1.0 means every content word of the sentence is present in the passage.
 */
export function tokenSupport(sentence: string, passage: string): number {
  const s = tokenize(sentence);
  if (s.length === 0) return 1;
  const p = new Set(tokenize(passage));
  return s.filter((t) => p.has(t)).length / s.length;
}
