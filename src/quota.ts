import { pool } from './db.ts';
import { env } from './env.ts';

const ALL_USERS = '*';
export type QuotaResult = 'ok' | 'user_limit' | 'global_limit';

/**
 * Counts one question for `key` today (UTC) unless it already reached `limit`.
 * Check and increment are one statement, so concurrent requests cannot both slip past the limit.
 */
async function takeOne(key: string, limit: number): Promise<boolean> {
  const { rowCount } = await pool.query(
    `INSERT INTO usage_daily (user_id, day, questions)
     VALUES ($1, (now() AT TIME ZONE 'UTC')::date, 1)
     ON CONFLICT (user_id, day)
     DO UPDATE SET questions = usage_daily.questions + 1
     WHERE usage_daily.questions < $2`,
    [key, limit],
  );
  return rowCount === 1;
}

export async function consumeDailyQuestion(userId: string): Promise<QuotaResult> {
  if (!(await takeOne(userId, env.DAILY_QUESTIONS_PER_USER))) return 'user_limit';
  if (!(await takeOne(ALL_USERS, env.DAILY_QUESTIONS_TOTAL))) return 'global_limit';
  return 'ok';
}

export function secondsUntilUtcMidnight(now = new Date()): number {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.ceil((midnight - now.getTime()) / 1000);
}
