# Rin 凛

A Telegram friend you talk to in Japanese.

Rin is a 23-year-old from Tokyo. She works as a penetration tester, but she has a whole life outside it: fashion and nails, café hopping with her best friend Misaki, karaoke, dramas, Call of Duty with friends, film photography, and her cat Mochi. She's deep into J-horror, Japanese urban legends and lucid dreaming, loves city pop, J-rock and anime, and has recently got into Afrobeats. She texts in casual Japanese pitched at your level and remembers what you talk about.

- **Levels** (`/level`): beginner (N5, with English under every message), intermediate, advanced
- **Corrections** (`/fix`): a short ✏️ line at the end of her message when your Japanese has a real mistake
- **🇬🇧 English** and **📖 Reading** (furigana + romaji) buttons under every message
- Texts like a person: several short bubbles with typing pauses, the odd emoji, and emoji reactions on your messages
- Waits a moment when you send a few texts in a row, then answers them together
- Texts you first when you've gone quiet for a while (only at sensible hours, and she stops after two unanswered texts)
- Talks shop when you bring it up: practical pentesting tips like a senior colleague (for authorized tests, labs and CTFs)
- Remembers things about you long-term (`/memory`): school, people, crushes, dreams
- Knows your local time, so she won't say おはよう at midnight
- Private: only the Telegram ids you list can talk to her

Her replies come from a free, open-weight language model through any OpenAI-compatible API. The default is OpenAI's open-weight `gpt-oss` on [Groq](https://console.groq.com)'s free tier, and [OpenRouter](https://openrouter.ai) free models work too. If a model is gone or rate limited, she falls back to the next one in `LLM_MODELS`.

## Run

Needs Node 22.13+.

```sh
cp .env.example .env   # add TELEGRAM_BOT_TOKEN (from @BotFather) and LLM_API_KEY (from console.groq.com/keys)
npm install
npm run build
npm start
```

`npm test` runs the tests.

## License

MIT
