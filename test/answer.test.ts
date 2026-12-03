import { expect, it } from 'vitest';
import { parseAnswer } from '../src/eval/answer.ts';

it('attaches each citation group to the sentence before it', () => {
  expect(parseAnswer('First fact. [a#0] Second fact. [b#1][c#2] Uncited tail.')).toEqual([
    { text: 'First fact.', citations: ['a#0'] },
    { text: 'Second fact.', citations: ['b#1', 'c#2'] },
    { text: 'Uncited tail.', citations: [] },
  ]);
});

it('gives only the last sentence before a citation the citation', () => {
  expect(parseAnswer('One. Two. [x#0]')).toEqual([
    { text: 'One.', citations: [] },
    { text: 'Two.', citations: ['x#0'] },
  ]);
});

it('splits comma-separated ids inside one bracket', () => {
  expect(parseAnswer('Fact. [a#0, b#1]')[0]!.citations).toEqual(['a#0', 'b#1']);
});
