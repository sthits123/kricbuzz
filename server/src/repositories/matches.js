import { pool } from '../database/connect.js';

const predictionBuckets = ['0-5', '6-10', '11+'];

function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function predictionPoints(predictedBucket, actualRuns) {
  const predictedIndex = predictionBuckets.indexOf(predictedBucket);
  const actualIndex = predictionBuckets.indexOf(bucketForRuns(actualRuns));
  const distance = Math.abs(predictedIndex - actualIndex);
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

export function toMatchBall(delivery) {
  return {
    innings: delivery.innings,
    over: delivery.overNumber ?? delivery.over,
    ball: delivery.ballNumber ?? delivery.ball,
    batter: delivery.batter,
    bowler: delivery.bowler,
    batterRuns: delivery.batterRuns,
    extras: delivery.extras,
    totalRuns: delivery.totalRuns,
    wickets: delivery.wickets,
    isLegal: delivery.isLegal,
    commentary: delivery.commentary ?? null,
  };
}

async function scoreCompletedOver(client, matchId, inningsNumber, overNumber, inningsCompleted) {
  const totals = await client.query(
    `SELECT COUNT(*) FILTER (WHERE is_legal)::INTEGER AS legal_balls,
            COALESCE(SUM(total_runs), 0)::INTEGER AS total_runs
       FROM balls
      WHERE match_id = $1 AND innings_number = $2 AND over_number = $3`,
    [matchId, inningsNumber, overNumber],
  );
  const { legal_balls: legalBalls, total_runs: totalRuns } = totals.rows[0];
  if (!inningsCompleted && Number(legalBalls) < 6) {
    return;
  }

  const scoringValues = predictionBuckets.flatMap((bucket) => [
    bucket,
    predictionPoints(bucket, Number(totalRuns)),
  ]);
  await client.query(
    `UPDATE predictions
        SET actual_runs = $1,
            points = CASE bucket
              WHEN $2 THEN $3
              WHEN $4 THEN $5
              WHEN $6 THEN $7
              ELSE 0
            END
      WHERE match_id = $8 AND innings_number = $9 AND over_number = $10
        AND points IS NULL`,
    [
      Number(totalRuns),
      ...scoringValues,
      matchId,
      inningsNumber,
      overNumber,
    ],
  );
}

export async function listMatches(db = pool) {
  const result = await db.query(`
    SELECT m.id, m.team_a_name, m.team_b_name, m.overs, m.status,
           i.innings_number, i.batting_team_name, i.bowling_team_name,
           i.total_runs, i.wickets, i.legal_balls, i.current_run_rate,
           i.completed
      FROM matches m
      LEFT JOIN LATERAL (
        SELECT innings_number, batting_team_name, bowling_team_name,
               total_runs, wickets, legal_balls, current_run_rate, completed
          FROM match_innings
         WHERE match_id = m.id
         ORDER BY innings_number DESC
         LIMIT 1
      ) i ON true
     ORDER BY m.created_at DESC, m.id DESC
  `);

  return result.rows.map((row) => {
    const legalBalls = Number(row.legal_balls ?? 0);
    const currentInnings = row.innings_number === null
      ? null
      : Number(row.innings_number);

    return {
      id: String(row.id),
      teamA: row.team_a_name,
      teamB: row.team_b_name,
      oversLimit: Number(row.overs),
      status: row.status,
      currentInnings,
      scoreboard: currentInnings === null
        ? null
        : {
            innings: currentInnings,
            battingTeam: row.batting_team_name,
            bowlingTeam: row.bowling_team_name,
            totalRuns: Number(row.total_runs),
            wickets: Number(row.wickets),
            overs: formatOvers(legalBalls),
            legalBalls,
            ballsRemaining: row.completed
              ? 0
              : Math.max(0, Number(row.overs) * 6 - legalBalls),
            runRate: Number(row.current_run_rate),
            completed: row.completed,
          },
    };
  });
}

export async function getMatchBalls(matchId, since, db = pool) {
  const match = await db.query('SELECT id FROM matches WHERE id = $1', [matchId]);
  if (match.rowCount === 0) {
    return null;
  }

  const result = await db.query(
    `SELECT seq, innings_number, over_number, ball_number, batter, bowler,
            batter_runs, extras, total_runs, wickets, is_legal, commentary
       FROM balls
      WHERE match_id = $1 AND seq > $2
      ORDER BY seq ASC`,
    [matchId, since],
  );

  return result.rows.map((row) => ({
    seq: Number(row.seq),
    ...toMatchBall({
      innings: Number(row.innings_number),
      over: Number(row.over_number),
      ball: Number(row.ball_number),
      batter: row.batter,
      bowler: row.bowler,
      batterRuns: Number(row.batter_runs),
      extras: row.extras,
      totalRuns: Number(row.total_runs),
      wickets: Number(row.wickets),
      isLegal: row.is_legal,
      commentary: row.commentary,
    }),
  }));
}

export async function updateBallCommentary(matchId, seq, commentary, db = pool) {
  const result = await db.query(
    `UPDATE balls SET commentary = $1
      WHERE match_id = $2 AND seq = $3`,
    [commentary, matchId, seq],
  );
  return result.rowCount === 1;
}

export async function persistDelivery(client, matchId, inningsId, delivery, state) {
  await client.query('BEGIN');
  try {
    const sequence = await client.query(
      `UPDATE matches
          SET last_delivery_seq = last_delivery_seq + 1
        WHERE id = $1
        RETURNING last_delivery_seq AS seq`,
      [matchId],
    );
    if (sequence.rowCount !== 1) {
      throw new Error(`Match ${matchId} does not exist while persisting a delivery`);
    }

    await client.query(
      `INSERT INTO balls
         (match_id, seq, innings_id, innings_number, over_number, ball_number,
          batter, bowler, batter_runs, extras, total_runs, wickets, is_legal)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13)`,
      [
        matchId,
        sequence.rows[0].seq,
        inningsId,
        delivery.innings,
        delivery.overNumber,
        delivery.ballNumber,
        delivery.batter,
        delivery.bowler,
        delivery.batterRuns,
        JSON.stringify(delivery.extras),
        delivery.totalRuns,
        delivery.wickets,
        delivery.isLegal,
      ],
    );
    const scoreboard = await client.query(
      `UPDATE match_innings
          SET total_runs = $1, wickets = $2, legal_balls = $3, overs = $4,
              current_run_rate = $5, completed = $6
        WHERE id = $7`,
      [
        state.totalRuns,
        state.wickets,
        state.legalBalls,
        state.overs,
        state.currentRunRate,
        state.completed,
        inningsId,
      ],
    );
    if (scoreboard.rowCount !== 1) {
      throw new Error(`Innings ${inningsId} does not exist while persisting a delivery`);
    }
    if (state.completed || (delivery.isLegal && state.legalBalls % 6 === 0)) {
      await scoreCompletedOver(
        client,
        matchId,
        delivery.innings,
        delivery.overNumber,
        state.completed,
      );
    }
    await client.query('COMMIT');
    return { seq: sequence.rows[0].seq };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Could not persist delivery or roll back its transaction',
      );
    }
    throw error;
  }
}
