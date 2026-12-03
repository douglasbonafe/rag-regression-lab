import type { PolicyDoc, User } from './corpus.ts';
import { ExtractiveGenerator, type ExtractiveGeneratorConfig, type Generator } from './generator.ts';
import { llmGeneratorFromEnv } from './llm-generator.ts';
import { Retriever, type RetrievedChunk, type RetrieverConfig } from './retriever.ts';

export interface PipelineConfig {
  name: string;
  description: string;
  retriever: RetrieverConfig;
  generator: ExtractiveGeneratorConfig;
}

export interface PipelineOutput {
  retrieved: RetrievedChunk[];
  answer: string;
}

export class RagPipeline {
  readonly retriever: Retriever;
  private readonly generator: Generator;

  constructor(
    readonly config: PipelineConfig,
    docs: PolicyDoc[],
    generator?: Generator,
  ) {
    this.retriever = new Retriever(docs, config.retriever);
    this.generator = generator ?? new ExtractiveGenerator(config.generator);
  }

  async ask(question: string, user: User, asOf: string): Promise<PipelineOutput> {
    const retrieved = this.retriever.search(question, user, asOf);
    const answer = await this.generator.generate(question, retrieved);
    return { retrieved, answer };
  }
}

/** Extractive generator by default; RAG_GENERATOR=llm swaps in the optional LLM generator. */
export function createPipeline(config: PipelineConfig, docs: PolicyDoc[], env: NodeJS.ProcessEnv = process.env): RagPipeline {
  const generator = env.RAG_GENERATOR === 'llm' ? llmGeneratorFromEnv(env) : undefined;
  return new RagPipeline(config, docs, generator);
}
