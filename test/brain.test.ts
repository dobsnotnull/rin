import { describe, it, expect } from 'vitest';
import { Brain, LlmError, clean, parseReply, systemPrompt } from '../src/brain.js';
import { Store } from '../src/store.js';
import { typingMs } from '../src/bot.js';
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
    expect(calls[0]!.body).toMatchObject({ model: 'openai/gpt-oss-120b', reasoning_effort: 'medium', messages: [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'hi' }] });
  });

  it('falls back to the next model when one is gone or rate limited', async () => {
    const { http, calls } = fakeFetch([{ status: 404, body: 'model not found' }, ok('いいね')]);
    expect(await new Brain(cfg, http).chat('S', [])).toBe('いいね');
    expect(calls.map((c) => c.body.model)).toEqual(['openai/gpt-oss-120b', 'qwen/qwen3.8-27b']);
    expect(calls[1]!.body.reasoning_effort).toBeUndefined();
  });

  it('reports rate limits and bad keys', async () => {
    await expect(new Brain(cfg, fakeFetch([{ status: 429, body: '' }, { status: 429, body: '' }, { status: 429, body: '' }]).http).chat('S', [])).rejects.toMatchObject({ kind: 'rate' });
    await expect(new Brain(cfg, fakeFetch([{ status: 401, body: '' }]).http).chat('S', [])).rejects.toBeInstanceOf(LlmError);
  });

  it('strips reasoning tags and builds the prompt', () => {
    expect(clean('<think>hmm</think>\nまじで？')).toBe('まじで？');
    const p = systemPrompt({ level: 'beginner', corrections: false, now: 'Friday 21:00', facts: ['Has lucid dreams'] });
    expect(p).toContain('凛 (Rin)');
    expect(p).toContain('- Has lucid dreams');
    expect(p).toContain('Corrections are OFF');
    expect(p).toContain('Friday 21:00');
  });
});

describe('parseReply', () => {
  it('splits bubbles, pulls out a reaction and facts', () => {
    const p = parseReply('[react:❤️]えー まじで？！\n*No way?!*\n[next]\nこわすぎ 😱\n[remember: Has a crush on someone at school]');
    expect(p.react).toBe('❤');
    expect(p.bubbles).toEqual(['えー まじで？！\n*No way?!*', 'こわすぎ 😱']);
    expect(p.remember).toEqual(['Has a crush on someone at school']);
  });

  it('ignores unknown reactions and splits paragraphs when the separator is missing', () => {
    const p = parseReply('[react:🍕]ねえ\n\nきいて');
    expect(p.react).toBeUndefined();
    expect(p.bubbles).toEqual(['ねえ', 'きいて']);
  });
});

describe('pacing', () => {
  it('never sends more than three bubbles', () => {
    expect(parseReply('a[next]b[next]c[next]d[next]e').bubbles).toEqual(['a', 'b', 'c\nd\ne']);
    expect(parseReply('すごいね\n[次] 何人？').bubbles).toEqual(['すごいね', '何人？']);
  });
  it('takes longer to type longer bubbles, ignoring the English line', () => {
    expect(typingMs('うん\n*Yeah*')).toBe(1500 + 2 * 180);
    expect(typingMs('あ'.repeat(200))).toBe(12_000);
  });
});

describe('Store', () => {
  it('keeps settings and memory across /new, and dedupes facts', () => {
    const s = new Store(':memory:', { level: 'beginner', facts: ['Loves horror'] });
    const c = s.addFacts({ ...s.chat(1), level: 'advanced', messages: [{ role: 'user', content: 'x' }] }, ['loves horror', 'Name is Tobi']);
    s.save(1, c);
    s.reset(1);
    expect(s.chat(1)).toMatchObject({ level: 'advanced', messages: [], facts: ['Loves horror', 'Name is Tobi'] });
    expect(s.chatIds()).toEqual([1]);
    s.saveBurst(1, 5, 'a\nb');
    expect(s.burst(1, 5)).toBe('a\nb');
  });
});
