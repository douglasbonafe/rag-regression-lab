import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export interface PolicyDoc {
  id: string;
  family: string;
  title: string;
  version: number;
  /** ISO date (YYYY-MM-DD) from which this version applies. */
  effective: string;
  /** Id of the version this document replaces, or null. */
  supersedes: string | null;
  /** Groups allowed to read the document. */
  acl: string[];
  owner: string;
  body: string;
}

export interface User {
  id: string;
  role: string;
  groups: string[];
}

const REQUIRED = ['id', 'family', 'title', 'version', 'effective', 'acl', 'owner'] as const;

export function parseDoc(raw: string, source = '<inline>'): PolicyDoc {
  const m = raw.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`${source}: missing front matter`);
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split('\n')) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  for (const key of REQUIRED) {
    if (!meta[key]) throw new Error(`${source}: front matter field "${key}" is required`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.effective!)) throw new Error(`${source}: effective must be YYYY-MM-DD`);
  const version = Number(meta.version);
  if (!Number.isInteger(version) || version < 1) throw new Error(`${source}: version must be a positive integer`);
  return {
    id: meta.id!,
    family: meta.family!,
    title: meta.title!,
    version,
    effective: meta.effective!,
    supersedes: meta.supersedes ? meta.supersedes : null,
    acl: meta.acl!.split(',').map((g) => g.trim()).filter(Boolean),
    owner: meta.owner!,
    body: m[2]!.trim(),
  };
}

export function loadCorpus(dir: string): PolicyDoc[] {
  const docs = readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => parseDoc(readFileSync(join(dir, f), 'utf8'), f));
  const ids = new Set<string>();
  for (const d of docs) {
    if (ids.has(d.id)) throw new Error(`duplicate document id ${d.id}`);
    ids.add(d.id);
  }
  for (const d of docs) {
    if (d.supersedes && !ids.has(d.supersedes)) throw new Error(`${d.id} supersedes unknown document ${d.supersedes}`);
  }
  return docs;
}

export function loadUsers(path: string): User[] {
  return JSON.parse(readFileSync(path, 'utf8')) as User[];
}

export function canRead(user: User, doc: Pick<PolicyDoc, 'acl'>): boolean {
  return doc.acl.some((g) => user.groups.includes(g));
}
