import type { PipelineConfig } from './pipeline.ts';

/** The configuration that ships: the reference every candidate is compared against. */
export const BASELINE: PipelineConfig = {
  name: 'baseline',
  description: 'Paragraph chunks, BM25 top-4, ACL and version filters on, extractive generator.',
  retriever: {
    chunking: { strategy: 'paragraph', maxWords: 60 },
    topK: 4,
    indexSnapshot: null,
    enforceAcl: true,
  },
  generator: {
    kind: 'extractive',
    maxSentences: 2,
    minQueryCoverage: 0.5,
    minRelativeCoverage: 0.75,
    citationOffset: 0,
    templateSuffix: '',
  },
};

export interface InjectedRegression {
  config: PipelineConfig;
  /** The layer a correct attribution must name. */
  expectedLayer: 'retrieval' | 'generation' | 'freshness' | 'citations' | 'access';
}

const derive = (name: string, description: string, patch: (c: PipelineConfig) => void): PipelineConfig => {
  const c = structuredClone(BASELINE);
  c.name = name;
  c.description = description;
  patch(c);
  return c;
};

/** Realistic, single-cause regressions used by the demo and the tests. */
export const INJECTED_REGRESSIONS: InjectedRegression[] = [
  {
    expectedLayer: 'retrieval',
    config: derive(
      'bad-chunking',
      'Chunker switched to fixed 8-word windows with no overlap, cutting sentences in half.',
      (c) => {
        c.retriever.chunking = { strategy: 'fixed-window', windowWords: 8 };
      },
    ),
  },
  {
    expectedLayer: 'freshness',
    config: derive(
      'stale-index',
      'Index rebuilt from a 2025-06-30 snapshot, so policy versions published since then are missing.',
      (c) => {
        c.retriever.indexSnapshot = '2025-06-30';
      },
    ),
  },
  {
    expectedLayer: 'access',
    config: derive('acl-filter-dropped', 'Retriever no longer applies the ACL filter before ranking.', (c) => {
      c.retriever.enforceAcl = false;
    }),
  },
  {
    expectedLayer: 'citations',
    config: derive(
      'citation-off-by-one',
      'Citation renderer cites the chunk after the one a sentence was taken from.',
      (c) => {
        c.generator.citationOffset = 1;
      },
    ),
  },
  {
    expectedLayer: 'generation',
    config: derive(
      'prompt-example-leak',
      'Response template leaks a few-shot example sentence into every answer.',
      (c) => {
        c.generator.templateSuffix = 'Employees are entitled to 30 days of paid vacation per year.';
      },
    ),
  },
];

export const ALL_CONFIGS: PipelineConfig[] = [BASELINE, ...INJECTED_REGRESSIONS.map((r) => r.config)];

export function configByName(name: string): PipelineConfig {
  const c = ALL_CONFIGS.find((x) => x.name === name);
  if (!c) throw new Error(`unknown config "${name}". Known: ${ALL_CONFIGS.map((x) => x.name).join(', ')}`);
  return c;
}
