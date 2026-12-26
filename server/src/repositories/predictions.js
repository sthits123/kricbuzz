import { pool } from '../database/connect.js';

export class PredictionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function createPrediction(userId, matchId, prediction, db = pool) {
  const client = await db.connect();
  let transactionStarted = false;
  try {
    await client.query('BEGIN');
    transactionStarted = true;

    // Delivery commits update this row, so this lock closes the over-start race.
    const match = await client.query(
      'SELECT overs, status FROM matches WHERE id = $1 FOR UPDATE',
      [matchId],
    );
    if (match.rowCount === 0) {
      throw new PredictionError(404, 'Match not found');
    }
    if (!['scheduled', 'simulating'].includes(match.rows[0].status)) {
      throw new PredictionError(409, 'Match is not accepting predictions');
    }
    if (prediction.over > Number(match.rows[0].overs)) {
      throw new PredictionError(400, 'Over is outside the match limit');
    }

    const innings = await client.query(
      `SELECT completed
         FROM match_innings
        WHERE match_id = $1 AND innings_number = $2
        FOR UPDATE`,
      [matchId, prediction.innings],
    );
    if (innings.rows[0]?.completed) {
      throw new PredictionError(409, 'Innings has already completed');
    }

    const started = await client.query(
      `SELECT EXISTS (
         SELECT 1 FROM balls
          WHERE match_id = $1 AND innings_number = $2 AND over_number = $3
       ) AS started`,
      [matchId, prediction.innings, prediction.over],
    );
    if (started.rows[0].started) {
      throw new PredictionError(409, 'Predictions for this over are locked');
    }

    const result = await client.query(
      `INSERT INTO predictions (user_id, match_id, innings_number, over_number, bucket)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, innings_number, over_number, bucket`,
      [userId, matchId, prediction.innings, prediction.over, prediction.bucket],
    );
    await client.query('COMMIT');
    transactionStarted = false;
    return result.rows[0];
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Could not save prediction or roll back its transaction',
        );
      }
    }
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
      throw new PredictionError(409, 'Prediction already submitted for this over');
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function getMatchLeaderboard(matchId, db = pool) {
  const match = await db.query('SELECT id FROM matches WHERE id = $1', [matchId]);
  if (match.rowCount === 0) {
    return null;
  }

  const result = await db.query(
    `SELECT u.name,
            COALESCE(SUM(p.points), 0)::INTEGER AS total_points,
            COUNT(p.id)::INTEGER AS prediction_count
       FROM predictions p
       JOIN users u ON u.id = p.user_id
      WHERE p.match_id = $1
      GROUP BY u.id, u.name
      ORDER BY total_points DESC, prediction_count DESC, u.name ASC, u.id ASC`,
    [matchId],
  );
  return result.rows.map((row) => ({
    name: row.name,
    totalPoints: Number(row.total_points),
    predictionCount: Number(row.prediction_count),
  }));
}
