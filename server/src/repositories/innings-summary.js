import { pool } from '../database/connect.js';

function extrasFor(delivery) {
  if (typeof delivery.extras === 'string') {
    return JSON.parse(delivery.extras);
  }
  return delivery.extras ?? { type: null, runs: 0 };
}

function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function summarizeDeliveries(innings, deliveries) {
  const batters = new Map();
  const bowlers = new Map();
  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const delivery of deliveries) {
    const batterRuns = Number(delivery.batter_runs);
    const deliveryRuns = Number(delivery.total_runs);
    const deliveryWickets = Number(delivery.wickets);
    const extras = extrasFor(delivery);

    totalRuns += deliveryRuns;
    wickets += deliveryWickets;
    if (delivery.is_legal) legalBalls += 1;

    batters.set(
      delivery.batter,
      (batters.get(delivery.batter) ?? 0) + batterRuns,
    );

    const bowler = bowlers.get(delivery.bowler) ?? {
      wickets: 0,
      runsConceded: 0,
      legalBalls: 0,
    };
    bowler.wickets += deliveryWickets;
    bowler.runsConceded += deliveryRuns -
      (['bye', 'leg-bye'].includes(extras.type) ? Number(extras.runs) : 0);
    if (delivery.is_legal) bowler.legalBalls += 1;
    bowlers.set(delivery.bowler, bowler);
  }

  const topBatter = [...batters.entries()]
    .sort(([nameA, runsA], [nameB, runsB]) => runsB - runsA || nameA.localeCompare(nameB))[0];
  const bestBowler = [...bowlers.entries()]
    .sort(([nameA, figuresA], [nameB, figuresB]) =>
      figuresB.wickets - figuresA.wickets ||
      figuresA.runsConceded - figuresB.runsConceded ||
      figuresB.legalBalls - figuresA.legalBalls ||
      nameA.localeCompare(nameB))[0];

  const topScoringBatter = topBatter
    ? { name: topBatter[0], runs: topBatter[1] }
    : null;
  const bestBowling = bestBowler
    ? {
        name: bestBowler[0],
        wickets: bestBowler[1].wickets,
        runsConceded: bestBowler[1].runsConceded,
        overs: formatOvers(bestBowler[1].legalBalls),
      }
    : null;
  const statistics = {
    innings: Number(innings.innings_number),
    battingTeam: innings.batting_team_name,
    bowlingTeam: innings.bowling_team_name,
    totalRuns,
    wickets,
    oversPlayed: formatOvers(legalBalls),
    topScoringBatter,
    bestBowling,
  };

  const candidates = deliveries.map((delivery) => {
    const extras = extrasFor(delivery);
    const parts = [
      `${delivery.batter} scored ${Number(delivery.batter_runs)} batter runs off ${delivery.bowler}`,
      `${Number(delivery.total_runs)} total runs`,
    ];
    if (Number(extras.runs) > 0) {
      parts.push(`${Number(extras.runs)} ${extras.type} extra runs`);
    }
    if (Number(delivery.wickets) > 0) parts.push('a wicket was recorded');
    return {
      id: `delivery-${delivery.seq}`,
      text: `Over ${delivery.over_number}.${delivery.ball_number}: ${parts.join(', ')}.`,
    };
  });

  return { statistics, candidates };
}

export async function getInningsSummaryFacts(matchId, inningsNumber, db = pool) {
  const client = await db.connect();
  let transactionStarted = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    transactionStarted = true;

    const match = await client.query('SELECT id FROM matches WHERE id = $1', [matchId]);
    if (match.rowCount === 0) {
      await client.query('COMMIT');
      transactionStarted = false;
      return { matchExists: false };
    }

    const inningsResult = await client.query(
      `SELECT innings_number, batting_team_name, bowling_team_name, completed, summary
         FROM match_innings
        WHERE match_id = $1 AND innings_number = $2`,
      [matchId, inningsNumber],
    );
    if (inningsResult.rowCount === 0) {
      await client.query('COMMIT');
      transactionStarted = false;
      return { matchExists: true, inningsExists: false };
    }

    const innings = inningsResult.rows[0];
    if (innings.summary) {
      await client.query('COMMIT');
      transactionStarted = false;
      return {
        matchExists: true,
        inningsExists: true,
        completed: innings.completed,
        summary: innings.summary,
      };
    }

    const deliveryResult = await client.query(
      `SELECT seq, over_number, ball_number, batter, bowler,
              batter_runs, extras, total_runs, wickets, is_legal
         FROM balls
        WHERE match_id = $1 AND innings_number = $2
        ORDER BY seq`,
      [matchId, inningsNumber],
    );
    const { statistics, candidates } = summarizeDeliveries(
      innings,
      deliveryResult.rows,
    );

    await client.query('COMMIT');
    transactionStarted = false;
    return {
      matchExists: true,
      inningsExists: true,
      completed: innings.completed,
      statistics,
      candidates,
    };
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Could not load innings summary facts or roll back its transaction',
        );
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function saveInningsSummary(matchId, inningsNumber, summary, db = pool) {
  const result = await db.query(
    `UPDATE match_innings
        SET summary = $1::jsonb
      WHERE match_id = $2 AND innings_number = $3
        AND completed = true AND summary IS NULL`,
    [JSON.stringify(summary), matchId, inningsNumber],
  );
  return result.rowCount === 1;
}

export async function getInningsSummaryRecord(matchId, inningsNumber, db = pool) {
  const result = await db.query(
    `SELECT m.id AS match_id, i.innings_number, i.completed, i.summary
       FROM matches m
       LEFT JOIN match_innings i
         ON i.match_id = m.id AND i.innings_number = $2
      WHERE m.id = $1`,
    [matchId, inningsNumber],
  );
  if (result.rowCount === 0) return { matchExists: false };
  if (result.rows[0].innings_number === null) {
    return { matchExists: true, inningsExists: false };
  }
  return {
    matchExists: true,
    inningsExists: true,
    completed: result.rows[0].completed,
    summary: result.rows[0].summary,
  };
}
