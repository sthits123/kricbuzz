import { pool } from '../database/connect.js';

export async function matchExists(matchId, db = pool) {
  const result = await db.query('SELECT id FROM matches WHERE id = $1', [matchId]);
  return result.rowCount > 0;
}

export async function persistChatMessage(matchId, userId, text, db = pool) {
  const client = await db.connect();
  let transactionStarted = false;
  try {
    await client.query('BEGIN');
    transactionStarted = true;

    const match = await client.query(
      'SELECT id FROM matches WHERE id = $1 FOR KEY SHARE',
      [matchId],
    );
    if (match.rowCount === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return null;
    }

    const user = await client.query(
      'SELECT name FROM users WHERE id = $1 FOR KEY SHARE',
      [userId],
    );
    if (user.rowCount === 0) {
      throw new Error('Authenticated chat user no longer exists');
    }

    const result = await client.query(
      `INSERT INTO match_chat_messages (match_id, user_id, text)
       VALUES ($1, $2, $3)
       RETURNING id, text, created_at`,
      [matchId, userId, text],
    );
    await client.query('COMMIT');
    transactionStarted = false;

    return {
      id: String(result.rows[0].id),
      user: user.rows[0].name,
      text: result.rows[0].text,
      createdAt: new Date(result.rows[0].created_at).toISOString(),
    };
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Could not persist chat message or roll back its transaction',
        );
      }
    }
    throw error;
  } finally {
    client.release();
  }
}
