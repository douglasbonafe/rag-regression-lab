import { readFileSync } from 'node:fs';

export interface EvalQuestion {
  id: string;
  user: string;
  question: string;
  /** Date the question is asked on; defaults to the dataset's defaultAsOf. */
  asOf?: string;
  /** Policy families that hold the answer. Empty or absent for questions that must be refused. */
  relevantFamilies?: string[];
  /** Strings that must appear in a correct answer (and, for retrieval, in a retrieved chunk). */
  expectedFacts?: string[];
  /** True when the user may not see the answer, or no policy covers it. */
  expectAbstain?: boolean;
}

export interface EvalDataset {
  defaultAsOf: string;
  questions: EvalQuestion[];
}

export function loadDataset(path: string): EvalDataset {
  const ds = JSON.parse(readFileSync(path, 'utf8')) as EvalDataset;
  const seen = new Set<string>();
  for (const q of ds.questions) {
    if (seen.has(q.id)) throw new Error(`duplicate question id ${q.id}`);
    seen.add(q.id);
    const answerable = (q.relevantFamilies?.length ?? 0) > 0;
    if (answerable === Boolean(q.expectAbstain)) {
      throw new Error(`${q.id}: set either relevantFamilies+expectedFacts or expectAbstain, not both or neither`);
    }
    if (answerable && !(q.expectedFacts?.length)) throw new Error(`${q.id}: expectedFacts is required`);
  }
  return ds;
}
