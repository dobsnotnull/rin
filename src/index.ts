import { Bot } from 'grammy';
import { autoRetry } from '@grammyjs/auto-retry';
import { loadEnv } from './config.js';
import { Store } from './store.js';
import { Brain } from './brain.js';
import { buildBot } from './bot.js';
import { CloudFile } from './cloudfile.js';
import { forgiveOldTaps, hostedUrl, startHosted } from './hosted.js';

const env = loadEnv();
const cloud = process.env.DATABASE_URL ? new CloudFile(process.env.DATABASE_URL, env.DB_PATH, 'rin.db') : null;
if (cloud) console.log((await cloud.restore()) ? '[rin] memory loaded from the cloud' : '[rin] no memory in the cloud yet');
const store = new Store(env.DB_PATH, { level: env.DEFAULT_LEVEL, facts: env.ABOUT_ME });
cloud?.watch(store);
const bot = new Bot(env.TELEGRAM_BOT_TOKEN);
bot.api.config.use(autoRetry({ maxRetryAttempts: 2, maxDelaySeconds: 10 }));
forgiveOldTaps(bot);
await bot.init();
const rin = buildBot(bot, env, store, new Brain(env));

await bot.api.setMyCommands([
  { command: 'level', description: 'How hard my Japanese is' },
  { command: 'fix', description: 'Corrections on/off' },
  { command: 'memory', description: 'What I remember about you' },
  { command: 'new', description: 'Start our chat over' },
  { command: 'help', description: 'What I can do' },
]);

// No sleep notice: a friend who answers a little late is normal.
const hosted = hostedUrl() ? await startHosted(bot, { token: env.TELEGRAM_BOT_TOKEN, sequential: true }) : null;
if (!hosted) void bot.start({
  allowed_updates: ['message', 'callback_query'],
  onStart: (me) => console.log(`[rin] @${me.username} running on ${env.LLM_MODELS.join(', ')} via ${new URL(env.LLM_BASE_URL).host}`),
});

const stop = async () => {
  rin.stop();
  if (hosted) hosted.stop(); else void bot.stop().catch(() => {});
  await cloud?.close();
  setTimeout(() => process.exit(0), 300);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
