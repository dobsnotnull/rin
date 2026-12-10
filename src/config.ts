import 'dotenv/config';
import { z } from 'zod';

const ids = z.string().default('').transform((s) => s.split(',').map((x) => Number(x.trim())).filter(Boolean));
const list = (d: string) => z.string().default(d).transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean));

export const LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
export type Level = (typeof LEVELS)[number];

export const env = z.object({
  TELEGRAM_BOT_TOKEN: z.string().min(10),
  // Any OpenAI-compatible chat API. Default: Groq's free tier (key from console.groq.com).
  // OpenRouter works too: https://openrouter.ai/api/v1 with a ":free" model.
  LLM_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
  LLM_API_KEY: z.string().min(1),
  // Tried in order: if one is gone or rate limited, Rin uses the next.
  LLM_MODELS: list('openai/gpt-oss-120b,openai/gpt-oss-20b'),
  // low | medium | high for reasoning models; empty = don't send it.
  REASONING_EFFORT: z.string().default('low'),
  // How many recent messages Rin remembers.
  HISTORY: z.coerce.number().int().positive().default(40),
  ALLOWED_USER_IDS: ids, // empty = anyone
  TIMEZONE: z.string().default('Africa/Lagos'),
  DEFAULT_LEVEL: z.enum(LEVELS).default('beginner'),
  DB_PATH: z.string().default('data/rin.db'),
});
export type Env = z.infer<typeof env>;
export const loadEnv = () => env.parse(process.env);
