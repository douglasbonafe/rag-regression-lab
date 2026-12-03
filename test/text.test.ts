import { describe, expect, it } from 'vitest';
import { normalize, splitSentences, tokenize, tokenSupport } from '../src/rag/text.ts';

describe('tokenize', () => {
  it('lowercases, drops stopwords and strips plural endings', () => {
    expect(tokenize('How many Days per week can I work remotely?')).toEqual(['day', 'week', 'work', 'remotely']);
    expect(tokenize('Policies and passes')).toEqual(['policy', 'passe']);
  });
  it('keeps numbers as tokens', () => {
    expect(tokenize('Capped at 55 EUR')).toEqual(['capped', '55', 'eur']);
  });
});

describe('splitSentences', () => {
  it('splits on terminal punctuation followed by a capital or digit', () => {
    expect(splitSentences('First one. Second one! 3 is a number? yes')).toEqual(['First one.', 'Second one!', '3 is a number? yes']);
  });
  it('does not split inside times or amounts', () => {
    expect(splitSentences('Hours are 10:00 to 15:00. Budget is 1,200 EUR.')).toEqual(['Hours are 10:00 to 15:00.', 'Budget is 1,200 EUR.']);
  });
});

describe('tokenSupport', () => {
  it('is the share of the sentence content words found in the passage', () => {
    // content words: remote, day, three -> passage has remote + day
    expect(tokenSupport('Remote days: three', 'Remote day allowance is two')).toBeCloseTo(2 / 3);
    expect(tokenSupport('Remote days', 'nothing relevant')).toBe(0);
  });
  it('treats a sentence without content words as supported', () => {
    expect(tokenSupport('It is.', 'anything')).toBe(1);
  });
});

it('normalize collapses whitespace and case', () => {
  expect(normalize('  A  B\nC ')).toBe('a b c');
});
