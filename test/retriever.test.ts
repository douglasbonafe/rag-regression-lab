import { describe, expect, it } from 'vitest';
import { Retriever, type RetrieverConfig } from '../src/rag/retriever.ts';
import { doc, employee, hrPartner } from './helpers.ts';

const docs = [
  doc({ id: 'rw-v1', family: 'remote-work', version: 1, effective: '2024-01-01', body: 'Remote work is allowed two days per week.' }),
  doc({ id: 'rw-v2', family: 'remote-work', version: 2, effective: '2026-03-01', supersedes: 'rw-v1', body: 'Remote work is allowed three days per week.' }),
  doc({ id: 'rw-v3', family: 'remote-work', version: 3, effective: '2027-01-01', supersedes: 'rw-v2', body: 'Remote work is allowed four days per week.' }),
  doc({ id: 'sev', acl: ['hr'], body: 'Severance for remote work staff is two weeks per year.' }),
];
const cfg: RetrieverConfig = { chunking: { strategy: 'paragraph', maxWords: 60 }, topK: 5, indexSnapshot: null, enforceAcl: true };
const ids = (r: { id: string }[]) => r.map((c) => c.id);

describe('Retriever', () => {
  it('serves the highest version already in force on the asked date', () => {
    const r = new Retriever(docs, cfg);
    expect(ids(r.search('remote work days', employee, '2025-06-01'))).toEqual(['rw-v1#0']);
    expect(ids(r.search('remote work days', employee, '2026-06-01'))).toEqual(['rw-v2#0']);
    expect(ids(r.search('remote work days', employee, '2027-02-01'))).toEqual(['rw-v3#0']);
    // A version applies from its effective date inclusive.
    expect(ids(r.search('remote work days', employee, '2026-03-01'))).toEqual(['rw-v2#0']);
    expect(ids(r.search('remote work days', employee, '2026-02-28'))).toEqual(['rw-v1#0']);
  });

  it('drops documents the user may not read, unless the ACL filter is disabled', () => {
    expect(ids(new Retriever(docs, cfg).search('severance remote work', employee, '2026-06-01'))).not.toContain('sev#0');
    expect(ids(new Retriever(docs, cfg).search('severance remote work', hrPartner, '2026-06-01'))[0]).toBe('sev#0');
    expect(ids(new Retriever(docs, { ...cfg, enforceAcl: false }).search('severance', employee, '2026-06-01'))).toEqual(['sev#0']);
  });

  it('with an old snapshot, never sees versions published after it and serves the old one', () => {
    const stale = new Retriever(docs, { ...cfg, indexSnapshot: '2025-01-01' });
    expect(stale.chunks.map((c) => c.docId)).toEqual(['rw-v1', 'sev']);
    expect(ids(stale.search('remote work days', employee, '2026-06-01'))).toEqual(['rw-v1#0']);
  });

  it('returns at most topK chunks in descending score order with 1-based ranks', () => {
    const r = new Retriever(docs, { ...cfg, topK: 1, enforceAcl: false });
    const hits = r.search('severance weeks', employee, '2026-06-01');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.rank).toBe(1);
    const all = new Retriever(docs, { ...cfg, enforceAcl: false }).search('remote work severance', employee, '2026-06-01');
    for (let i = 1; i < all.length; i++) expect(all[i - 1]!.score).toBeGreaterThanOrEqual(all[i]!.score);
  });
});
