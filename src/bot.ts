import { Bot, GrammyError, InlineKeyboard, type Context } from 'grammy';
import { LEVELS, type Env, type Level } from './config.js';
import type { Store, Msg } from './store.js';
import { LlmError, systemPrompt, type Brain } from './brain.js';
import { splitMarkdown, toTelegramHtml } from './render.js';

const buttons = () => new InlineKeyboard().text('🇬🇧 English', 'en').text('📖 Reading', 'rd');
const LEVEL_LABEL: Record<Level, string> = { beginner: '🌱 Beginner (N5)', intermediate: '🌿 Intermediate (N4–N3)', advanced: '🌳 Advanced' };

/** Keeps "typing…" showing while Rin thinks. */
function typing(ctx: Context) {
  const ping = () => void ctx.replyWithChatAction('typing').catch(() => {});
  ping();
  const t = setInterval(ping, 4500);
  return () => clearInterval(t);
}

async function send(ctx: Context, markdown: string) {
  const parts = splitMarkdown(markdown);
  for (let i = 0; i < parts.length; i++) {
    const reply_markup = i === parts.length - 1 ? buttons() : undefined;
    await ctx.reply(toTelegramHtml(parts[i]!), { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup })
      .catch(() => ctx.reply(parts[i]!, { reply_markup }));
  }
}

export function buildBot(bot: Bot, env: Env, store: Store, brain: Brain) {
  const allowed = new Set(env.ALLOWED_USER_IDS);
  const busy = new Set<string>();

  // Rin is a one-on-one friend: private chats only, and only the people on the list.
  bot.use(async (ctx, next) => {
    if (ctx.chat && ctx.chat.type !== 'private') return;
    if (allowed.size && ctx.from && !allowed.has(ctx.from.id)) {
      if (ctx.message) await ctx.reply('ごめんね、知らない人とは話せないの 🙏 (This bot is private.)');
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
    await ctx.reply(
      `やっほー！凛（りん）だよ 👋\n<i>Hiya! I'm Rin.</i>\n\n` +
      `I'm from Tokyo, I work at a café and draw a lot. Talk to me about anything, in Japanese or English, and I'll answer in Japanese at your level. ` +
      `Tap <b>🇬🇧 English</b> or <b>📖 Reading</b> under any of my messages if you get stuck.\n\n` +
      `/level how hard my Japanese is (now: ${LEVEL_LABEL[c.level]})\n` +
      `/fix my ✏️ corrections on or off (now: ${c.corrections ? 'on' : 'off'})\n` +
      `/new forget our chat and start over`,
      { parse_mode: 'HTML' });
  });
  bot.command('help', (ctx) => ctx.reply('/level change difficulty\n/fix corrections on/off\n/new start over\n\nUnder my messages: 🇬🇧 English translates, 📖 Reading shows furigana and romaji.'));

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
    await ctx.reply(corrections ? '✏️ Corrections on. I’ll point out mistakes at the end of my messages.' : '🤐 Corrections off. I’ll just chat.');
  });

  bot.command('new', async (ctx) => {
    store.reset(ctx.chat.id);
    await ctx.reply('🆕 OK, fresh start! はじめまして…なんてね 😄');
  });

  // 🇬🇧 English / 📖 Reading buttons work on the text of the message they sit under.
  bot.callbackQuery(['en', 'rd'], async (ctx) => {
    const m = ctx.callbackQuery.message;
    const text = m && 'text' in m ? m.text : undefined;
    const key = `${ctx.chat!.id}:${m?.message_id}:${ctx.callbackQuery.data}`;
    if (!text || busy.has(key)) return ctx.answerCallbackQuery();
    busy.add(key);
    const en = ctx.callbackQuery.data === 'en';
    await ctx.answerCallbackQuery(en ? 'Translating…' : 'Adding readings…');
    const done = typing(ctx);
    try {
      const out = await brain.explain(en ? 'english' : 'reading', text);
      await ctx.reply(`${en ? '🇬🇧' : '📖'} ${out}`, { reply_parameters: { message_id: m!.message_id, allow_sending_without_reply: true } });
    } catch (e) {
      console.error('[rin] button:', e);
      await ctx.reply(errorText(e));
    } finally {
      done();
      busy.delete(key);
    }
  });

  const clock = () => new Intl.DateTimeFormat('en-GB', { timeZone: env.TIMEZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date());

  bot.on(['message:text', 'message:sticker', 'message:photo'], async (ctx) => {
    if (ctx.message.text?.startsWith('/')) return;
    const chatId = ctx.chat.id;
    if (busy.has(`chat:${chatId}`)) return;
    const m = ctx.message;
    const said = m.sticker ? `[sends a sticker ${m.sticker.emoji ?? ''}]`
      : m.photo ? `[sends a photo you can't open${m.caption ? `, with the caption: ${m.caption}` : ''}]`
      : m.text!.trim();

    busy.add(`chat:${chatId}`);
    const done = typing(ctx);
    try {
      const chat = store.chat(chatId);
      const messages: Msg[] = [...chat.messages, { role: 'user' as const, content: said }].slice(-env.HISTORY);
      if (messages[0]?.role === 'assistant') messages.shift();
      const reply = await brain.chat(systemPrompt(chat.level, chat.corrections, clock()), messages);
      store.save(chatId, { ...chat, messages: [...messages, { role: 'assistant' as const, content: reply }] });
      done();
      await send(ctx, reply);
    } catch (e) {
      console.error('[rin] error:', e);
      await ctx.reply(errorText(e));
    } finally {
      done();
      busy.delete(`chat:${chatId}`);
    }
  });

  bot.on('message', (ctx) => ctx.reply('ごめん、テキストかスタンプでお願い！ (Text or stickers only.)'));

  bot.catch((err) => {
    if (err.error instanceof GrammyError) console.error('[rin] telegram:', err.error.description);
    else console.error('[rin] error:', err.error);
  });
}

function errorText(e: unknown): string {
  if (e instanceof LlmError && e.kind === 'auth') return '⚠️ The language model key isn’t working. Check LLM_API_KEY in .env.';
  if (e instanceof LlmError && e.kind === 'rate') return '😵 ちょっと疲れた… (Free-tier limit hit. Try again in a minute.)';
  return '⚠️ 電波わるいかも… (Couldn’t reach the model. Try again.)';
}
