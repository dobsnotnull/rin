import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Level } from './config.js';

export interface Msg { role: 'user' | 'assistant'; content: string }

export interface Chat { messages: Msg[]; level: Level; corrections: boolean }

export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string, private readonly defaultLevel: Level) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS chats (id INTEGER PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);`);
  }

  chat(id: number): Chat {
    const r = this.db.prepare('SELECT data FROM chats WHERE id = ?').get(id) as { data: string } | undefined;
    return r ? JSON.parse(r.data) as Chat : { messages: [], level: this.defaultLevel, corrections: true };
  }

  save(id: number, c: Chat) {
    this.db.prepare(`INSERT INTO chats (id, data, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`).run(id, JSON.stringify(c), Date.now());
  }

  /** Forget the conversation but keep the settings. */
  reset(id: number) { this.save(id, { ...this.chat(id), messages: [] }); }
}
