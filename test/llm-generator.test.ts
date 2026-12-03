import { describe, expect, it, vi } from 'vitest';
import { ABSTAIN_ANSWER } from '../src/rag/generator.ts';
import { LlmGenerator, llmGeneratorFromEnv } from '../src/rag/llm-generator.ts';
import type { RetrievedChunk } from '../src/rag/retriever.ts';

const retrieved = [{ id: 'vpn#1', docId: 'vpn', text: 'VPN sessions expire after 12 hours.' } as RetrievedChunk];

describe('LlmGenerator', () => {
  it('sends an OpenAI-compatible request with the excerpts and their ids', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: ' Answer. [vpn#1] ' } }] })));
    const g = new LlmGenerator({ baseUrl: 'http://llm.local/v1/', model: 'm', apiKey: 'k', fetchImpl });
    expect(await g.generate('When do VPN sessions expire?', retrieved)).toBe('Answer. [vpn#1]');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://llm.local/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer k');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: 'm', temperature: 0 });
    expect(body.messages[1].content).toContain('[vpn#1] VPN sessions expire after 12 hours.');
    expect(body.messages[0].content).toContain(ABSTAIN_ANSWER);
  });

  it('abstains without calling the model when nothing was retrieved', async () => {
    const fetchImpl = vi.fn();
    expect(await new LlmGenerator({ baseUrl: 'x', model: 'm', fetchImpl }).generate('q', [])).toBe(ABSTAIN_ANSWER);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('surfaces HTTP errors and empty responses', async () => {
    const failing = new LlmGenerator({ baseUrl: 'x', model: 'm', fetchImpl: async () => new Response('no', { status: 503 }) });
    await expect(failing.generate('q', retrieved)).rejects.toThrow('HTTP 503');
    const empty = new LlmGenerator({ baseUrl: 'x', model: 'm', fetchImpl: async () => new Response('{"choices":[]}') });
    await expect(empty.generate('q', retrieved)).rejects.toThrow('no message content');
  });

  it('requires base URL and model from the environment', () => {
    expect(() => llmGeneratorFromEnv({})).toThrow('RAG_LLM_BASE_URL');
  });
});
