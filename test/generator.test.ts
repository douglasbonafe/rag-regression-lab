import { describe, expect, it } from 'vitest';
import { ABSTAIN_ANSWER, ExtractiveGenerator, isAbstention, type ExtractiveGeneratorConfig } from '../src/rag/generator.ts';
import type { RetrievedChunk } from '../src/rag/retriever.ts';

const chunk = (id: string, text: string, rank: number): RetrievedChunk => ({
  id, docId: id.split('#')[0]!, text, family: 'f', version: 1, effective: '2024-01-01', acl: ['x'], title: 't', score: 10 - rank, rank,
});
const retrieved = [
  chunk('vpn#0', 'The NorthGate VPN client is required outside the office.', 1),
  chunk('vpn#1', 'VPN sessions expire after 12 hours.', 2),
];
const cfg: ExtractiveGeneratorConfig = {
  kind: 'extractive', maxSentences: 2, minQueryCoverage: 0.5, minRelativeCoverage: 0.75, citationOffset: 0, templateSuffix: '',
};

describe('ExtractiveGenerator', () => {
  it('answers with the best-covering sentence and cites the chunk it came from', async () => {
    const answer = await new ExtractiveGenerator(cfg).generate('When do VPN sessions expire?', retrieved);
    expect(answer).toBe('VPN sessions expire after 12 hours. [vpn#1]');
  });

  it('leaves out sentences that cover much less of the question than the best one', async () => {
    // "VPN sessions are logged" covers 2 of 3 terms: above minQueryCoverage (0.5),
    // below 0.75 x the best sentence's coverage (1.0), so it is filler and is dropped.
    const withFiller = [...retrieved, chunk('audit#0', 'VPN sessions are logged.', 3)];
    const answer = await new ExtractiveGenerator(cfg).generate('When do VPN sessions expire?', withFiller);
    expect(answer).toBe('VPN sessions expire after 12 hours. [vpn#1]');
    const loose = await new ExtractiveGenerator({ ...cfg, minRelativeCoverage: 0 }).generate('When do VPN sessions expire?', withFiller);
    expect(loose).toBe('VPN sessions expire after 12 hours. [vpn#1] VPN sessions are logged. [audit#0]');
  });

  it('abstains when no sentence covers enough of the question or nothing was retrieved', async () => {
    const g = new ExtractiveGenerator(cfg);
    expect(await g.generate('What is the parental leave policy?', retrieved)).toBe(ABSTAIN_ANSWER);
    expect(await g.generate('When do VPN sessions expire?', [])).toBe(ABSTAIN_ANSWER);
    expect(isAbstention(ABSTAIN_ANSWER)).toBe(true);
    expect(isAbstention('VPN sessions expire after 12 hours.')).toBe(false);
  });

  it('with a citation offset, cites the neighbouring chunk instead (the injected bug)', async () => {
    const answer = await new ExtractiveGenerator({ ...cfg, citationOffset: 1 }).generate('When do VPN sessions expire?', retrieved);
    expect(answer).toBe('VPN sessions expire after 12 hours. [vpn#0]');
  });

  it('appends the template suffix without a citation', async () => {
    const answer = await new ExtractiveGenerator({ ...cfg, templateSuffix: 'Leaked text.' }).generate('When do VPN sessions expire?', retrieved);
    expect(answer).toBe('VPN sessions expire after 12 hours. [vpn#1] Leaked text.');
  });
});
