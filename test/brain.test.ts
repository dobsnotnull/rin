import { describe, it, expect } from 'vitest';
import { Brain, LlmError, clean, systemPrompt } from '../src/brain.js';
import { Store } from '../src/store.js';
import { env } from '../src/config.js';

const cfg = env.parse({ TELEGRAM_BOT_TOKEN: 'x'.repeat(20), LLM_API_KEY: 'k' });

function fakeFetch(replies: Array<{ status: number; body: unknown }>) {
  const calls: Array<{ url: string; body: any }> = [];
  const http = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(init.body as string) });
    const r = replies.shift()!;
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  return { http, calls };
}
const ok = (text: string) => ({ status: 200, body: { choices: [{ message: { content: text } }] } });

describe('Brain', () => {
  it('sends the persona and history to an OpenAI-compatible API', async () => {
    const { http, calls } = fakeFetch([ok('やっほー！')]);
    const r = await new Brain(cfg, http).chat('SYS', [{ role: 'user', content: 'hi' }]);
    expect(r).toBe('やっほー！');
    expect(calls[0]!.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(calls[0]!.body).toMatchObject({ model: 'openai/gpt-oss-120b', reasoning_effort: 'low', messages: [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'hi' }] });
  });

  it('falls back to the next model when one is gone or rate limited', async () => {
    const { http, calls } = fakeFetch([{ status: 404, body: 'model not found' }, ok('いいね')]);
    expect(await new Brain(cfg, http).chat('S', [])).toBe('いいね');
    expect(calls.map((c) => c.body.model)).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
  });

  it('reports rate limits and bad keys', async () => {
    await expect(new Brain(cfg, fakeFetch([{ status: 429, body: '' }, { status: 429, body: '' }]).http).chat('S', [])).rejects.toMatchObject({ kind: 'rate' });
    await expect(new Brain(cfg, fakeFetch([{ status: 401, body: '' }]).http).chat('S', [])).rejects.toBeInstanceOf(LlmError);
  });

  it('strips reasoning tags and builds the prompt', () => {
    expect(clean('<think>hmm</think>\nまじで？')).toBe('まじで？');
    const p = systemPrompt('beginner', false, 'Friday 21:00');
    expect(p).toContain('凛 (Rin)');
    expect(p).toContain('Corrections are OFF');
    expect(p).toContain('Friday 21:00');
  });
});

describe('Store', () => {
  it('keeps settings across /new', () => {
    const s = new Store(':memory:', 'beginner');
    s.save(1, { level: 'advanced', corrections: false, messages: [{ role: 'user', content: 'x' }] });
    s.reset(1);
    expect(s.chat(1)).toEqual({ level: 'advanced', corrections: false, messages: [] });
  });
});
