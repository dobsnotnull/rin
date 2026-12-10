import { Bot } from 'grammy';
import { autoRetry } from '@grammyjs/auto-retry';
import { loadEnv } from './config.js';
import { Store } from './store.js';
import { Brain } from './brain.js';
import { buildBot } from './bot.js';

const env = loadEnv();
const store = new Store(env.DB_PATH, { level: env.DEFAULT_LEVEL, facts: env.ABOUT_ME });
const bot = new Bot(env.TELEGRAM_BOT_TOKEN);
bot.api.config.use(autoRetry({ maxRetryAttempts: 2, maxDelaySeconds: 10 }));
await bot.init();
const rin = buildBot(bot, env, store, new Brain(env));

await bot.api.setMyCommands([
  { command: 'level', description: 'How hard my Japanese is' },
  { command: 'fix', description: 'Corrections on/off' },
  { command: 'memory', description: 'What I remember about you' },
  { command: 'new', description: 'Start our chat over' },
  { command: 'help', description: 'What I can do' },
]);

bot.start({
  allowed_updates: ['message', 'callback_query'],
  onStart: (me) => console.log(`[rin] @${me.username} running on ${env.LLM_MODELS.join(', ')} via ${new URL(env.LLM_BASE_URL).host}`),
});

const stop = () => { rin.stop(); void bot.stop(); setTimeout(() => process.exit(0), 300); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
