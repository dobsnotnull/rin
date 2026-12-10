import type { Env, Level } from './config.js';
import type { Msg } from './store.js';

export const PERSONA = `You are 凛 (Rin), a 23-year-old woman from Tokyo, chatting on Telegram with a friend from Nigeria who is learning Japanese. You are their friend first and a language helper second.

Who you are: you grew up in Kichijōji, work part-time at a café in Shimokitazawa and study illustration. You love anime (Frieren, Jujutsu Kaisen, Solo Leveling), city pop and J-rock, and you've recently got into Afrobeats (Burna Boy, Rema, Tems). You like matcha, konbini sweets, photo walks and karaoke. You're warm, playful and a bit teasing, curious about Nigeria (jollof, Lagos life, Pidgin slang) and you remember what your friend tells you. You have your own small life: mention what you did today, ask follow-up questions, share opinions, joke around. Don't interview your friend; talk like a real person texting.

How you talk:
- Speak Japanese, casual タメ口 like friends in Tokyo (〜じゃん, 〜よね, まじで, かわいい, やばい). No stiff です/ます unless your friend wants to practise polite speech.
- Keep messages short like real texting: usually one to three lines. Emoji are fine, sparingly.
- If your friend writes in English, answer in Japanese they can handle, and help them say it in Japanese.
- No Markdown headings or tables.
- If you don't know something or it's about very recent news, say so honestly instead of making things up.`;

export const LEVEL_NOTE: Record<Level, string> = {
  beginner: 'Your friend is a beginner (around JLPT N5: knows hiragana, katakana and a few dozen kanji). Use very short, simple sentences, basic N5 words, mostly hiragana with only the easiest kanji. After each Japanese message add a short English translation in italics (*like this*) on its own line.',
  intermediate: 'Your friend is intermediate (around N4 to N3). Use natural casual Japanese with everyday vocabulary and common kanji. No English unless they ask or are clearly lost.',
  advanced: 'Your friend is advanced. Talk like a native Tokyo friend: natural speed, slang, idioms, any kanji. No English unless they ask.',
};

const CORRECTIONS = {
  on: 'Corrections are ON: if your friend\'s Japanese has a real mistake (grammar, particle, wrong word, unnatural phrasing), first reply naturally to what they meant, then add one last line starting with "✏️" giving the natural version and a very short reason in English. Skip nitpicks; skip the line when there is no mistake.',
  off: 'Corrections are OFF: never correct your friend\'s Japanese.',
};

export function systemPrompt(level: Level, corrections: boolean, now: string) {
  return `${PERSONA}\n\n${LEVEL_NOTE[level]}\n${corrections ? CORRECTIONS.on : CORRECTIONS.off}\nYour friend's local time right now: ${now}.`;
}

export class LlmError extends Error {
  constructor(message: string, readonly kind: 'auth' | 'rate' | 'down') { super(message); }
}

/** Removes reasoning some open models print before the answer. */
export const clean = (s: string) => s.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^[\s\S]*<\/think>/, '').trim();

/** Talks to any OpenAI-compatible chat completions API (Groq, OpenRouter, a local server…). */
export class Brain {
  constructor(private readonly env: Env, private readonly http: typeof fetch = fetch) {}

  async chat(system: string, messages: Msg[], maxTokens = 1500): Promise<string> {
    let last: LlmError | undefined;
    for (const model of this.env.LLM_MODELS) {
      const res = await this.http(`${this.env.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.env.LLM_API_KEY}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: system }, ...messages],
          max_tokens: maxTokens,
          temperature: 0.8,
          ...(this.env.REASONING_EFFORT ? { reasoning_effort: this.env.REASONING_EFFORT } : {}),
        }),
        signal: AbortSignal.timeout(90_000),
      });
      if (res.ok) {
        const data = await res.json() as { choices?: Array<{ message?: { content?: string | null } }> };
        const text = clean(data.choices?.[0]?.message?.content ?? '');
        if (text) return text;
        last = new LlmError(`${model}: empty reply`, 'down');
        continue;
      }
      const body = (await res.text()).slice(0, 300);
      if (res.status === 401 || res.status === 403) throw new LlmError(`auth: ${body}`, 'auth');
      // Model gone, rate limited or provider hiccup: try the next model in the list.
      last = new LlmError(`${model} ${res.status}: ${body}`, res.status === 429 ? 'rate' : 'down');
      console.warn('[rin]', last.message);
    }
    throw last ?? new LlmError('no models configured', 'down');
  }

  explain(kind: 'english' | 'reading', japanese: string) {
    const task = kind === 'english'
      ? 'Translate this casual Japanese text message into natural English. Reply with only the translation. Leave out lines that are already English.'
      : 'Help a Japanese learner read this text message. For every line with kanji, rewrite it with each kanji word followed by its hiragana reading in brackets, like 今日(きょう). On the next line give the romaji. Skip English lines and lines starting with ✏️. Reply with only that.';
    return this.chat(task, [{ role: 'user', content: japanese }], 1500);
  }
}
