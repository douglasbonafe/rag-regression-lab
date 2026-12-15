import { canRead, type PolicyDoc, type User } from '../rag/corpus.ts';
import { normalize, tokenize } from '../rag/text.ts';
import type { EvalDataset, EvalQuestion } from '../eval/dataset.ts';
import { docsInForce } from '../eval/layers.ts';

export interface Candidate {
  task: string;
  docId: string;
  user: string;
  question: string;
  /** Verbatim span of the source paragraph that a correct answer must contain. */
  answer: string;
}

/** Automated checks, in the order they run. A candidate is rejected by the first one it fails. */
export const CHECKS = [
  'span-not-in-source',
  'answer-in-question',
  'user-cannot-read-source',
  'source-not-in-force',
  'answer-in-another-policy',
  'duplicate-question',
] as const;
export type Check = (typeof CHECKS)[number];

/** A question this similar (token Jaccard) to one already in the set, for the same policy, is a duplicate. */
export const DUPLICATE_JACCARD = 0.6;
/** A question whose content words all appear in the source paragraph is "leaky": BM25 finds it too easily. */
export const LEAKY_OVERLAP = 1.0;

export interface ReviewedCandidate extends Candidate {
  family: string;
  rejectedBy: Check | null;
  detail: string;
  /** Share of the question's content words that occur in the source paragraph. */
  overlap: number;
  leaky: boolean;
}

export function jaccard(a: string, b: string): number {
  const x = new Set(tokenize(a));
  const y = new Set(tokenize(b));
  if (x.size === 0 && y.size === 0) return 1;
  const inter = [...x].filter((t) => y.has(t)).length;
  return inter / (x.size + y.size - inter);
}

export function overlapWithSource(question: string, source: string): number {
  const q = tokenize(question);
  if (q.length === 0) return 0;
  const s = new Set(tokenize(source));
  return q.filter((t) => s.has(t)).length / q.length;
}

/**
 * Runs the automated checks. The checks use the corpus metadata the question writer never saw:
 * versions, effective dates, ACLs, and every other policy.
 */
export function autoReview(
  candidates: Candidate[],
  docs: PolicyDoc[],
  users: User[],
  handSet: EvalDataset,
): ReviewedCandidate[] {
  const byId = new Map(docs.map((d) => [d.id, d]));
  const userById = new Map(users.map((u) => [u.id, u]));
  const asOf = handSet.defaultAsOf;
  const inForce = docsInForce(docs, asOf);
  const kept: { question: string; family: string }[] = handSet.questions.flatMap((q) =>
    (q.relevantFamilies ?? []).map((family) => ({ question: q.question, family })),
  );

  return candidates.map((c) => {
    const doc = byId.get(c.docId);
    const user = userById.get(c.user);
    if (!doc) throw new Error(`${c.task}: unknown document ${c.docId}`);
    if (!user) throw new Error(`${c.task}: unknown user ${c.user}`);
    const answer = normalize(c.answer);
    const overlap = overlapWithSource(c.question, doc.body);
    const base = { ...c, family: doc.family, overlap: Math.round(overlap * 100) / 100, leaky: overlap >= LEAKY_OVERLAP };
    const reject = (rejectedBy: Check, detail: string): ReviewedCandidate => ({ ...base, rejectedBy, detail });

    if (!normalize(doc.body).includes(answer)) return reject('span-not-in-source', `"${c.answer}" is not in ${doc.id}`);
    if (normalize(c.question).includes(answer)) return reject('answer-in-question', 'the question contains its own answer');
    if (!canRead(user, doc)) return reject('user-cannot-read-source', `${user.id} (${user.groups.join(',')}) may not read ${doc.id} (${doc.acl.join(',')})`);
    if (!inForce.has(doc.id)) return reject('source-not-in-force', `${doc.id} is not the version in force on ${asOf}`);
    const other = docs.find(
      (d) => d.family !== doc.family && inForce.has(d.id) && canRead(user, d) && normalize(d.body).includes(answer),
    );
    if (other) return reject('answer-in-another-policy', `"${c.answer}" also appears in ${other.id}`);
    const dup = kept.find((k) => k.family === doc.family && jaccard(k.question, c.question) >= DUPLICATE_JACCARD);
    if (dup) return reject('duplicate-question', `too close to "${dup.question}"`);

    kept.push({ question: c.question, family: doc.family });
    return { ...base, rejectedBy: null, detail: '' };
  });
}

export interface HumanReview {
  reviewer: string;
  decisions: Record<string, { decision: 'accept' | 'reject'; note: string }>;
}

/** Accepted candidates as evaluation questions, ids prefixed with "s-". */
export function toDataset(reviewed: ReviewedCandidate[], human: HumanReview, defaultAsOf: string): EvalDataset {
  const questions: EvalQuestion[] = [];
  for (const r of reviewed) {
    if (r.rejectedBy) continue;
    const d = human.decisions[r.task];
    if (!d) throw new Error(`${r.task} passed the automated checks but has no human decision`);
    if (d.decision !== 'accept') continue;
    questions.push({ id: `s-${r.task}`, user: r.user, question: r.question, relevantFamilies: [r.family], expectedFacts: [r.answer] });
  }
  return { defaultAsOf, questions };
}
