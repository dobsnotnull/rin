import 'dotenv/config';
import { z } from 'zod';

const ids = z.string().default('').transform((s) => s.split(',').map((x) => Number(x.trim())).filter(Boolean));
const list = (d: string, sep = ',') => z.string().default(d).transform((s) => s.split(sep).map((x) => x.trim()).filter(Boolean));

export const LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
export type Level = (typeof LEVELS)[number];

export const env = z.object({
  TELEGRAM_BOT_TOKEN: z.string().min(10),
  // Any OpenAI-compatible chat API. Default: Groq's free tier (key from console.groq.com).
  // OpenRouter works too: https://openrouter.ai/api/v1 with a ":free" model.
  LLM_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
  LLM_API_KEY: z.string().min(1),
  // Tried in order: if one is gone or rate limited, Rin uses the next.
  LLM_MODELS: list('openai/gpt-oss-120b,qwen/qwen3.8-27b,openai/gpt-oss-20b'),
  // low | medium | high, sent to gpt-oss models only; empty = don't send it.
  REASONING_EFFORT: z.string().default('medium'),
  // How many recent messages Rin keeps word for word (older ones live on as notes).
  HISTORY: z.coerce.number().int().positive().default(60),
  ALLOWED_USER_IDS: ids, // empty = anyone
  TIMEZONE: z.string().default('Africa/Lagos'),
  DEFAULT_LEVEL: z.enum(LEVELS).default('beginner'),
  // Things Rin already knows about you, separated by |
  ABOUT_ME: list('', '|'),
  // Rin texts first after this many hours of silence (random in the range), only between these local hours.
  CHECKIN_AFTER_HOURS: list('5,12').transform((a) => [Number(a[0] ?? 5), Number(a[1] ?? a[0] ?? 12)] as const),
  CHECKIN_HOURS: list('9,22').transform((a) => [Number(a[0] ?? 9), Number(a[1] ?? 22)] as const),
  // Stop checking in after this many unanswered texts (0 = never text first).
  CHECKIN_MAX: z.coerce.number().int().nonnegative().default(2),
  DB_PATH: z.string().default('data/rin.db'),
});
export type Env = z.infer<typeof env>;
export const loadEnv = () => env.parse(process.env);
