import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Level } from './config.js';

export interface Msg { role: 'user' | 'assistant'; content: string }

export interface Chat {
  messages: Msg[];
  level: Level;
  corrections: boolean;
  /** Long-term notes about the friend, kept past the recent-message window. */
  facts: string[];
  lastUserAt: number;
  /** When Rin may text first if the friend stays quiet (0 = never). */
  nextPingAt: number;
  /** Check-ins sent since the friend last replied. */
  pings: number;
  /** Replies since Rin last put an emoji reaction on a message. */
  sinceReact: number;
}

const MAX_FACTS = 80;

export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string, private readonly defaults: Pick<Chat, 'level' | 'facts'>) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS chats (id INTEGER PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS bursts (chat_id INTEGER NOT NULL, message_id INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (chat_id, message_id));`);
  }

  /** Rows changed since it was opened (tells the cloud copy when to save). */
  changes(): number {
    return (this.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
  }

  /** Writes a clean copy of the whole database to a new file. */
  snapshot(to: string) {
    this.db.prepare('VACUUM INTO ?').run(to);
  }

  chat(id: number): Chat {
    const r = this.db.prepare('SELECT data FROM chats WHERE id = ?').get(id) as { data: string } | undefined;
    const base: Chat = { messages: [], level: this.defaults.level, corrections: true, facts: [...this.defaults.facts], lastUserAt: 0, nextPingAt: 0, pings: 0, sinceReact: 0 };
    return r ? { ...base, ...JSON.parse(r.data) as Partial<Chat> } : base;
  }

  chatIds(): number[] {
    return (this.db.prepare('SELECT id FROM chats').all() as Array<{ id: number }>).map((r) => r.id);
  }

  save(id: number, c: Chat) {
    this.db.prepare(`INSERT INTO chats (id, data, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`).run(id, JSON.stringify(c), Date.now());
  }

  addFacts(c: Chat, facts: string[]): Chat {
    const seen = new Set(c.facts.map((f) => f.toLowerCase()));
    const fresh = facts.filter((f) => f && !seen.has(f.toLowerCase()));
    return { ...c, facts: [...c.facts, ...fresh].slice(-MAX_FACTS) };
  }

  /** Forget the conversation but keep settings and what she knows about you. */
  reset(id: number) { this.save(id, { ...this.chat(id), messages: [] }); }

  /** The whole burst a bubble belongs to, so the English/Reading buttons cover all of it. */
  saveBurst(chatId: number, messageId: number, text: string) {
    this.db.prepare('INSERT OR REPLACE INTO bursts (chat_id, message_id, text) VALUES (?, ?, ?)').run(chatId, messageId, text);
  }

  burst(chatId: number, messageId: number) {
    return (this.db.prepare('SELECT text FROM bursts WHERE chat_id = ? AND message_id = ?').get(chatId, messageId) as { text: string } | undefined)?.text;
  }
}
