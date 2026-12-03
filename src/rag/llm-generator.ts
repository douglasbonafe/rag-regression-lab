import { ABSTAIN_ANSWER, type Generator } from './generator.ts';
import type { RetrievedChunk } from './retriever.ts';

/**
 * Optional generator backed by any OpenAI-compatible /chat/completions endpoint
 * (a hosted provider, or a local server such as Ollama or vLLM). It is never used in CI;
 * select it with RAG_GENERATOR=llm. The evaluator scores its answers with the same layer checks.
 */
export interface LlmGeneratorOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}

export function buildPrompt(question: string, retrieved: RetrievedChunk[]): { system: string; user: string } {
  const system = [
    'You answer employee questions using ONLY the policy excerpts provided.',
    'Copy facts exactly as written (numbers, dates, durations).',
    'End every sentence with the id of the excerpt that supports it, in square brackets, e.g. [remote-work-v2#0].',
    `If the excerpts do not answer the question, reply exactly: "${ABSTAIN_ANSWER}"`,
    'Answer in at most two sentences.',
  ].join('\n');
  const sources = retrieved.map((c) => `[${c.id}] ${c.text}`).join('\n');
  return { system, user: `Excerpts:\n${sources}\n\nQuestion: ${question}` };
}

export class LlmGenerator implements Generator {
  constructor(private readonly opts: LlmGeneratorOptions) {}

  async generate(question: string, retrieved: RetrievedChunk[]): Promise<string> {
    if (retrieved.length === 0) return ABSTAIN_ANSWER;
    const { system, user } = buildPrompt(question, retrieved);
    const doFetch = this.opts.fetchImpl ?? fetch;
    const res = await doFetch(`${this.opts.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.opts.model,
        temperature: 0,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (!res.ok) throw new Error(`LLM request failed: HTTP ${res.status}`);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = body.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error('LLM response had no message content');
    return content;
  }
}

export function llmGeneratorFromEnv(env: NodeJS.ProcessEnv = process.env): LlmGenerator {
  const baseUrl = env.RAG_LLM_BASE_URL;
  const model = env.RAG_LLM_MODEL;
  if (!baseUrl || !model) throw new Error('RAG_GENERATOR=llm needs RAG_LLM_BASE_URL and RAG_LLM_MODEL');
  return new LlmGenerator({ baseUrl, model, apiKey: env.RAG_LLM_API_KEY });
}
