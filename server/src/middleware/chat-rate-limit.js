import { pool } from '../database/connect.js';

export async function allowChatMessage(userId, db = pool) {
  const client = await db.connect();
  let transactionStarted = false;
  try {
    await client.query('BEGIN');
    transactionStarted = true;
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [userId]);
    await client.query(
      `DELETE FROM chat_rate_limit_events
        WHERE user_id = $1
          AND created_at <= clock_timestamp() - INTERVAL '10 seconds'`,
      [userId],
    );
    const result = await client.query(
      'SELECT COUNT(*)::INTEGER AS count FROM chat_rate_limit_events WHERE user_id = $1',
      [userId],
    );
    if (Number(result.rows[0].count) >= 5) {
      await client.query('COMMIT');
      transactionStarted = false;
      return false;
    }

    await client.query(
      'INSERT INTO chat_rate_limit_events (user_id) VALUES ($1)',
      [userId],
    );
    await client.query(
      `DELETE FROM chat_rate_limit_events
        WHERE user_id = $1
          AND id NOT IN (
            SELECT id FROM chat_rate_limit_events
             WHERE user_id = $1
             ORDER BY created_at DESC, id DESC
             LIMIT 5
          )`,
      [userId],
    );
    await client.query('COMMIT');
    transactionStarted = false;
    return true;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Could not check chat rate limit or roll back its transaction',
        );
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

export const chatRateLimiter = { allow: allowChatMessage };
