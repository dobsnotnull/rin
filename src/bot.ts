import { Bot, GrammyError, InlineKeyboard, type Context } from 'grammy';
import { LEVELS, type Env, type Level } from './config.js';
import type { Store, Msg, Chat } from './store.js';
import { LlmError, parseReply, systemPrompt, type Brain } from './brain.js';
import { toTelegramHtml } from './render.js';

const buttons = () => new InlineKeyboard().text('🇬🇧 English', 'en').text('📖 Reading', 'rd');
const LEVEL_LABEL: Record<Level, string> = { beginner: '🌱 Beginner (N5)', intermediate: '🌿 Intermediate (N4–N3)', advanced: '🌳 Advanced' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const HOUR = 3600_000;
/** Wait this long after your last text before answering, so a few quick texts get one reply. */
const GATHER_MS = 3500;
/** Replies between emoji reactions, at the least. */
const REACT_GAP = 6;

/** Roughly how long a person takes to type a bubble on a phone (the English line under it doesn't count). */
export function typingMs(bubble: string) {
  const japanese = bubble.split('\n').filter((l) => !/^\*.*\*$/.test(l.trim())).join('');
  return Math.min(12_000, 1500 + japanese.length * 180);
}

export function buildBot(bot: Bot, env: Env, store: Store, brain: Brain) {
  const allowed = new Set(env.ALLOWED_USER_IDS);
  const busy = new Set<string>();
  const inbox = new Map<number, { texts: string[]; lastMsgId: number; timer?: NodeJS.Timeout }>();
  const working = new Set<number>();

  const rand = ([a, b]: readonly [number, number]) => (a + Math.random() * Math.max(0, b - a)) * HOUR;
  const clock = () => new Intl.DateTimeFormat('en-GB', { timeZone: env.TIMEZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date());
  const localHour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: env.TIMEZONE, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  const prompt = (c: Chat) => systemPrompt({ level: c.level, corrections: c.corrections, now: clock(), facts: c.facts });

  /** Keeps "typing…" showing. */
  const typing = (chatId: number) => {
    const ping = () => void bot.api.sendChatAction(chatId, 'typing').catch(() => {});
    ping();
    const t = setInterval(ping, 4500);
    return () => clearInterval(t);
  };

  /** Sends bubbles one by one with a human typing pause between them. */
  const sendBubbles = async (chatId: number, bubbles: string[], thought = 0) => {
    let lastId: number | undefined;
    for (let i = 0; i < bubbles.length; i++) {
      const text = bubbles[i]!;
      // Pause about as long as a person takes to type this bubble (the first one partly happened while the model thought).
      const typed = typingMs(text);
      const wait = i === 0 ? Math.max(0, typed - thought) : typed;
      if (wait > 0) {
        const stopTyping = typing(chatId);
        await sleep(wait);
        stopTyping();
      }
      const reply_markup = i === bubbles.length - 1 ? buttons() : undefined;
      const m = await bot.api.sendMessage(chatId, toTelegramHtml(text), { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup })
        .catch(() => bot.api.sendMessage(chatId, text, { reply_markup }));
      lastId = m.message_id;
    }
    if (lastId !== undefined) store.saveBurst(chatId, lastId, bubbles.join('\n'));
  };

  /** Asks the model, then sends the reply as bubbles and saves everything. `extra` is a one-off cue that isn't stored. */
  const speak = async (chatId: number, chat: Chat, history: Msg[], extra?: string, reactTo?: number) => {
    const stopTyping = typing(chatId);
    const started = Date.now();
    let raw: string;
    try {
      raw = await brain.chat(prompt(chat), extra ? [...history, { role: 'user', content: extra }] : history);
    } finally { stopTyping(); }
    const p = parseReply(raw);
    // Reactions stay rare even if the model asks for one: at most one every few replies.
    const reacted = Boolean(reactTo && p.react && chat.sinceReact >= REACT_GAP);
    if (reacted) await bot.api.setMessageReaction(chatId, reactTo!, [{ type: 'emoji', emoji: p.react as '❤' }]).catch(() => {});
    if (!p.bubbles.length && !reacted) p.bubbles.push('ん？');
    const said: Msg[] = p.bubbles.length ? [{ role: 'assistant', content: p.bubbles.join('\n[next]\n') }] : [];
    const latest = store.chat(chatId);
    store.save(chatId, store.addFacts({ ...latest, messages: [...history, ...said], sinceReact: reacted ? 0 : latest.sinceReact + 1 }, p.remember));
    if (p.bubbles.length) await sendBubbles(chatId, p.bubbles, Date.now() - started);
  };

  // Rin is a one-on-one friend: private chats only, and only the people on the list.
  bot.use(async (ctx, next) => {
    if (ctx.chat && ctx.chat.type !== 'private') return;
    if (allowed.size && ctx.from && !allowed.has(ctx.from.id)) {
      if (ctx.message) await ctx.reply('ごめんね、知らない人とは話せないの 🙏');
      return;
    }
    await next();
  });

  const levelKeyboard = (cur: Level) => {
    const kb = new InlineKeyboard();
    for (const l of LEVELS) kb.text(`${l === cur ? '✅ ' : ''}${LEVEL_LABEL[l]}`, `lvl:${l}`).row();
    return kb;
  };

  bot.command('start', async (ctx) => {
    const c = store.chat(ctx.chat.id);
    store.save(ctx.chat.id, { ...c, lastUserAt: Date.now(), nextPingAt: Date.now() + rand(env.CHECKIN_AFTER_HOURS), pings: 0 });
    if (c.messages.length) return ctx.reply('おかえり〜！😊');
    await sendBubbles(ctx.chat.id, ['やっほー！凛（りん）だよ 👋\n*Hiya! I\'m Rin.*', 'とうきょうで ペンテスターしてる。よろしく 😎\n*I\'m a pentester in Tokyo. Nice to meet you.*', 'ねえ、なまえ おしえて？😊\n*Hey, tell me your name?*']);
  });

  bot.command('help', (ctx) => ctx.reply(
    'Just text me like a friend 😊\n\n/level how hard my Japanese is\n/fix ✏️ corrections on or off\n/memory what I remember about you\n/new start our chat over (I still remember you)\n\nUnder my messages: 🇬🇧 English translates, 📖 Reading shows furigana and romaji.'));

  bot.command('level', (ctx) => ctx.reply('どのレベルにする？ <i>Which level?</i>', { parse_mode: 'HTML', reply_markup: levelKeyboard(store.chat(ctx.chat.id).level) }));

  bot.callbackQuery(/^lvl:(\w+)$/, async (ctx) => {
    const level = ctx.match[1] as Level;
    if (!LEVELS.includes(level)) return ctx.answerCallbackQuery();
    store.save(ctx.chat!.id, { ...store.chat(ctx.chat!.id), level });
    await ctx.answerCallbackQuery(`OK: ${level}`);
    await ctx.editMessageReplyMarkup({ reply_markup: levelKeyboard(level) }).catch(() => {});
  });

  bot.command('fix', async (ctx) => {
    const c = store.chat(ctx.chat.id);
    const arg = ctx.match.trim().toLowerCase();
    const corrections = arg === 'on' ? true : arg === 'off' ? false : !c.corrections;
    store.save(ctx.chat.id, { ...c, corrections });
    await ctx.reply(corrections ? '✏️ Corrections on.' : '🤐 Corrections off.');
  });

  bot.command('memory', async (ctx) => {
    const f = store.chat(ctx.chat.id).facts;
    await ctx.reply(f.length ? `📓 What Rin remembers about you:\n\n${f.map((x) => `• ${x}`).join('\n')}` : '📓 Nothing yet. Tell her about yourself!');
  });

  bot.command('new', async (ctx) => {
    store.reset(ctx.chat.id);
    await ctx.reply('🆕 Fresh chat! (She still remembers you: /memory)');
  });

  // 🇬🇧 English / 📖 Reading cover the whole burst the button sits under.
  bot.callbackQuery(['en', 'rd'], async (ctx) => {
    const m = ctx.callbackQuery.message;
    const text = m ? store.burst(ctx.chat!.id, m.message_id) ?? ('text' in m ? m.text : undefined) : undefined;
    const key = `${ctx.chat!.id}:${m?.message_id}:${ctx.callbackQuery.data}`;
    if (!text || busy.has(key)) return ctx.answerCallbackQuery();
    busy.add(key);
    const en = ctx.callbackQuery.data === 'en';
    await ctx.answerCallbackQuery(en ? 'Translating…' : 'Adding readings…');
    const stop = typing(ctx.chat!.id);
    try {
      const out = await brain.explain(en ? 'english' : 'reading', text);
      await ctx.reply(`${en ? '🇬🇧' : '📖'} ${out}`, { reply_parameters: { message_id: m!.message_id, allow_sending_without_reply: true } });
    } catch (e) {
      console.error('[rin] button:', e);
      await ctx.reply(errorText(e));
    } finally {
      stop();
      busy.delete(key);
    }
  });

  /** Answers everything in the inbox, then anything that arrived while she was typing. */
  const answer = async (chatId: number) => {
    if (working.has(chatId)) return;
    working.add(chatId);
    try {
      for (let box = inbox.get(chatId); box?.texts.length; box = inbox.get(chatId)) {
        inbox.delete(chatId);
        const chat = store.chat(chatId);
        const history: Msg[] = [...chat.messages, { role: 'user' as const, content: box.texts.join('\n') }].slice(-env.HISTORY);
        while (history[0]?.role === 'assistant') history.shift();
        try {
          await speak(chatId, chat, history, undefined, box.lastMsgId);
        } catch (e) {
          console.error('[rin] error:', e);
          // Keep what they said so the next message carries on from it.
          store.save(chatId, { ...store.chat(chatId), messages: history });
          await bot.api.sendMessage(chatId, errorText(e)).catch(() => {});
        }
      }
    } finally {
      working.delete(chatId);
    }
  };

  bot.on(['message:text', 'message:sticker', 'message:photo', 'message:voice'], async (ctx: Context) => {
    const m = ctx.message!;
    if (m.text?.startsWith('/')) return;
    const chatId = ctx.chat!.id;
    const said = m.sticker ? `[sends a sticker ${m.sticker.emoji ?? ''}]`
      : m.photo ? `[sends a photo you can't open${m.caption ? `, with the caption: ${m.caption}` : ''}]`
      : m.voice ? '[sends a voice note you can\'t play right now]'
      : m.text!.trim();

    const c = store.chat(chatId);
    store.save(chatId, { ...c, lastUserAt: Date.now(), nextPingAt: Date.now() + rand(env.CHECKIN_AFTER_HOURS), pings: 0 });

    const box = inbox.get(chatId) ?? { texts: [], lastMsgId: 0 };
    box.texts.push(said);
    box.lastMsgId = m.message_id;
    if (box.timer) clearTimeout(box.timer);
    box.timer = setTimeout(() => void answer(chatId), GATHER_MS);
    inbox.set(chatId, box);
  });

  bot.on('message', (ctx) => ctx.reply('ごめん、それ開けない 😅'));

  /** Rin texts first when you've been quiet for a while, at sensible hours, and gives up after a couple of tries. */
  const checkIns = async () => {
    if (!env.CHECKIN_MAX) return;
    const h = localHour();
    const [from, to] = env.CHECKIN_HOURS;
    if (h < from || h >= to) return;
    for (const chatId of store.chatIds()) {
      if (allowed.size && !allowed.has(chatId)) continue;
      const c = store.chat(chatId);
      if (!c.lastUserAt || !c.nextPingAt || Date.now() < c.nextPingAt || c.pings >= env.CHECKIN_MAX) continue;
      if (working.has(chatId) || inbox.has(chatId)) continue;
      working.add(chatId);
      try {
        const hours = Math.round((Date.now() - c.lastUserAt) / HOUR);
        const cue = `[No new message from your friend: it's been about ${hours} hours since they last texted${c.pings ? ', and they haven\'t answered your last text yet' : ''}. Text them first, the way a real friend would: ask how they're doing or how something they told you went, share something from your day (brunch with Misaki, an outfit, a drama, a dream you had, Mochi, the weather), or bring up something fun (a song, a creepy story, a Japan thing). Pick something different from last time. Don't make a big deal of the silence.]`;
        const history = c.messages.slice(-env.HISTORY);
        while (history[0]?.role === 'assistant') history.shift();
        store.save(chatId, { ...c, pings: c.pings + 1, nextPingAt: Date.now() + rand([18, 30]) });
        await speak(chatId, { ...c }, history, cue);
        console.log(`[rin] checked in on ${chatId} after ${hours}h`);
      } catch (e) {
        console.error('[rin] check-in failed:', e);
      } finally {
        working.delete(chatId);
      }
    }
  };
  const timer = setInterval(() => void checkIns(), 10 * 60_000);
  setTimeout(() => void checkIns(), 60_000);

  bot.catch((err) => {
    if (err.error instanceof GrammyError) console.error('[rin] telegram:', err.error.description);
    else console.error('[rin] error:', err.error);
  });

  return { stop: () => clearInterval(timer), checkIns };
}

function errorText(e: unknown): string {
  if (e instanceof LlmError && e.kind === 'auth') return '⚠️ The language model key isn’t working. Check LLM_API_KEY in .env.';
  if (e instanceof LlmError && e.kind === 'rate') return 'ごめん、ちょっと今バタバタしてる💦 またあとで！\n(Free-tier limit hit. Try again in a bit.)';
  return 'あれ、電波わるいかも…📶 もう一回送って？\n(Couldn’t reach the model. Try again.)';
}
