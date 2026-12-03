import { parseDoc, type PolicyDoc, type User } from '../src/rag/corpus.ts';

export function doc(fields: Partial<PolicyDoc> & { id: string; body: string }): PolicyDoc {
  const d = {
    family: fields.id,
    title: fields.id,
    version: 1,
    effective: '2024-01-01',
    supersedes: null,
    acl: ['all-employees'],
    owner: 'Test',
    ...fields,
  };
  // Round-trip through the real parser so fixtures stay valid documents.
  return parseDoc(
    [
      '---',
      `id: ${d.id}`,
      `family: ${d.family}`,
      `title: ${d.title}`,
      `version: ${d.version}`,
      `effective: ${d.effective}`,
      `supersedes: ${d.supersedes ?? ''}`,
      `acl: ${d.acl.join(',')}`,
      `owner: ${d.owner}`,
      '---',
      d.body,
    ].join('\n'),
  );
}

export const employee: User = { id: 'emp', role: 'Engineer', groups: ['all-employees'] };
export const hrPartner: User = { id: 'hr', role: 'HR', groups: ['all-employees', 'hr'] };
