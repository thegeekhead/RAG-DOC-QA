import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { DB_PATH } from '../config';

/**
 * Chat history store: sessions + messages, persisted to SQLite.
 *
 * SQLite via better-sqlite3 is the right call for a single-process demo —
 * synchronous API, zero ops, single file. In production you'd swap to
 * Postgres or Azure Cosmos. The Db interface below is the seam: change
 * the implementation, leave callers untouched.
 */

let db: Database.Database | null = null;

function getDb(): Database.Database {
  if (db) return db;

  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL'); // better concurrency for reads during writes
  db.pragma('foreign_keys = ON');

  // Idempotent schema setup
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id           TEXT PRIMARY KEY,
      title        TEXT NOT NULL,
      created_at   INTEGER NOT NULL,
      updated_at   INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id           TEXT PRIMARY KEY,
      session_id   TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      role         TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content      TEXT NOT NULL,
      sources_json TEXT,                  -- JSON array of {source, page, content}; null for user
      created_at   INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_session_created
      ON messages (session_id, created_at);
  `);

  return db;
}

export interface Session {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface SourceRef {
  source: string;
  page: string | number;
  content: string;
}

export interface Message {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: SourceRef[];
  createdAt: number;
}

function newId(): string {
  // Tiny random ID — fine for a single-user demo. Swap for uuid in prod.
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// --- Sessions ---------------------------------------------------------------

export function createSession(title: string = 'New chat'): Session {
  const now = Date.now();
  const session: Session = { id: newId(), title, createdAt: now, updatedAt: now };
  getDb()
    .prepare('INSERT INTO sessions (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run(session.id, session.title, session.createdAt, session.updatedAt);
  return session;
}

export function listSessions(): Session[] {
  const rows = getDb()
    .prepare('SELECT id, title, created_at AS createdAt, updated_at AS updatedAt FROM sessions ORDER BY updated_at DESC')
    .all() as Session[];
  return rows;
}

export function getSession(id: string): Session | null {
  const row = getDb()
    .prepare('SELECT id, title, created_at AS createdAt, updated_at AS updatedAt FROM sessions WHERE id = ?')
    .get(id) as Session | undefined;
  return row ?? null;
}

export function renameSession(id: string, title: string): void {
  getDb()
    .prepare('UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?')
    .run(title, Date.now(), id);
}

export function touchSession(id: string): void {
  getDb().prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(Date.now(), id);
}

export function deleteSession(id: string): void {
  getDb().prepare('DELETE FROM sessions WHERE id = ?').run(id);
}

// --- Messages ---------------------------------------------------------------

export function addMessage(
  sessionId: string,
  role: 'user' | 'assistant',
  content: string,
  sources?: SourceRef[],
): Message {
  const msg: Message = {
    id: newId(),
    sessionId,
    role,
    content,
    sources,
    createdAt: Date.now(),
  };
  getDb()
    .prepare(
      'INSERT INTO messages (id, session_id, role, content, sources_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(
      msg.id,
      msg.sessionId,
      msg.role,
      msg.content,
      sources ? JSON.stringify(sources) : null,
      msg.createdAt,
    );
  touchSession(sessionId);
  return msg;
}

export function listMessages(sessionId: string): Message[] {
  const rows = getDb()
    .prepare(
      `SELECT id, session_id AS sessionId, role, content, sources_json AS sourcesJson, created_at AS createdAt
       FROM messages WHERE session_id = ? ORDER BY created_at ASC`,
    )
    .all(sessionId) as Array<Omit<Message, 'sources'> & { sourcesJson: string | null }>;

  return rows.map((r) => ({
    id: r.id,
    sessionId: r.sessionId,
    role: r.role,
    content: r.content,
    sources: r.sourcesJson ? (JSON.parse(r.sourcesJson) as SourceRef[]) : undefined,
    createdAt: r.createdAt,
  }));
}
