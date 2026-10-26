import { pool } from './db.ts';

const TITLE_LENGTH = 80;
const LIST_LIMIT = 50; // the sidebar shows recent conversations, not an archive

export type ThreadSummary = { threadId: string; title: string; updatedAt: string };

/** "  Is the Louvre\n open on Tuesday?  " → "Is the Louvre open on Tuesday?", cut at a word */
export function titleFrom(question: string): string {
  const flat = question.replace(/\s+/g, ' ').trim();
  if (flat.length <= TITLE_LENGTH) return flat;
  const cut = flat.slice(0, TITLE_LENGTH);
  const lastSpace = cut.lastIndexOf(' ');
  return `${lastSpace > TITLE_LENGTH / 2 ? cut.slice(0, lastSpace) : cut}…`;
}

/**
 * Records that the user asked a question in this conversation: the first question names it,
 * later ones only move it to the top of the list.
 */
export async function touchThread(userId: string, threadId: string, question: string) {
  await pool.query(
    `INSERT INTO threads (user_id, thread_id, title)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, thread_id) DO UPDATE SET updated_at = now()`,
    [userId, threadId, titleFrom(question)],
  );
}

/** The user's most recent conversations, newest first */
export async function listThreads(userId: string): Promise<ThreadSummary[]> {
  const { rows } = await pool.query<{ thread_id: string; title: string; updated_at: Date }>(
    `SELECT thread_id, title, updated_at FROM threads
     WHERE user_id = $1
     ORDER BY updated_at DESC
     LIMIT $2`,
    [userId, LIST_LIMIT],
  );
  return rows.map((r) => ({
    threadId: r.thread_id,
    title: r.title,
    updatedAt: r.updated_at.toISOString(),
  }));
}
