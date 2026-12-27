import { pool } from '../database/connect.js';

function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function deliveryFact(row) {
  const extras = row.extras?.runs
    ? `${row.extras.runs} ${row.extras.type} extra runs`
    : 'no extras';
  const wicket = Number(row.wickets) > 0 ? 'a wicket' : 'no wicket';
  return `Innings ${row.innings_number}, over ${row.over_number} ball ${row.ball_number}: ${row.batter} scored ${row.batter_runs} batter runs against ${row.bowler}, with ${extras}, for ${row.total_runs} total runs and ${wicket}.`;
}

export async function getMatchFacts(matchId, db = pool) {
  const client = await db.connect();
  let transactionStarted = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    transactionStarted = true;

    const match = await client.query(
      'SELECT team_a_name, team_b_name, overs, status FROM matches WHERE id = $1',
      [matchId],
    );
    if (match.rowCount === 0) {
      await client.query('ROLLBACK');
      transactionStarted = false;
      return null;
    }

    const [innings, overs, players, playerStats, deliveries] = await Promise.all([
      client.query(
        `SELECT innings_number, batting_team_name, bowling_team_name,
                total_runs, wickets, legal_balls, current_run_rate, completed
           FROM match_innings
          WHERE match_id = $1
          ORDER BY innings_number`,
        [matchId],
      ),
      client.query(
        `SELECT innings_number, over_number,
                COALESCE(SUM(total_runs), 0)::INTEGER AS total_runs,
                COUNT(*) FILTER (WHERE is_legal)::INTEGER AS legal_balls,
                COALESCE(SUM(wickets), 0)::INTEGER AS wickets
           FROM balls
          WHERE match_id = $1
          GROUP BY innings_number, over_number
          ORDER BY innings_number, over_number`,
        [matchId],
      ),
      client.query(
        `SELECT player
           FROM (
             SELECT batter AS player FROM balls WHERE match_id = $1
             UNION
             SELECT bowler AS player FROM balls WHERE match_id = $1
           ) recorded_players
          ORDER BY player`,
        [matchId],
      ),
      client.query(
        `WITH batter_totals AS (
           SELECT innings_number, batter AS player,
                  SUM(batter_runs)::INTEGER AS runs
             FROM balls
            WHERE match_id = $1
            GROUP BY innings_number, batter
         ),
         bowler_totals AS (
           SELECT innings_number, bowler AS player,
                  SUM(
                    total_runs -
                    CASE
                      WHEN extras->>'type' IN ('bye', 'leg-bye')
                      THEN COALESCE((extras->>'runs')::INTEGER, 0)
                      ELSE 0
                    END
                  )::INTEGER AS runs_conceded,
                  SUM(wickets)::INTEGER AS wickets,
                  COUNT(*) FILTER (WHERE is_legal)::INTEGER AS legal_balls
             FROM balls
            WHERE match_id = $1
            GROUP BY innings_number, bowler
         )
         SELECT 'batter'::TEXT AS player_role, innings_number, player,
                runs, NULL::INTEGER AS runs_conceded,
                NULL::INTEGER AS wickets, NULL::INTEGER AS legal_balls
           FROM batter_totals
         UNION ALL
         SELECT 'bowler'::TEXT AS player_role, innings_number, player,
                NULL::INTEGER AS runs, runs_conceded, wickets, legal_balls
           FROM bowler_totals
          ORDER BY innings_number, player_role, player`,
        [matchId],
      ),
      client.query(
        `SELECT seq, innings_number, over_number, ball_number, batter, bowler,
                batter_runs, extras, total_runs, wickets
           FROM balls
          WHERE match_id = $1
          ORDER BY seq`,
        [matchId],
      ),
    ]);

    const lastInnings = innings.rows.at(-1)?.innings_number;
    const facts = [{
      id: 'match',
      text: `Match: ${match.rows[0].team_a_name} vs ${match.rows[0].team_b_name}, ${match.rows[0].overs} overs per innings, status ${match.rows[0].status}.`,
    }];

    for (const row of innings.rows) {
      const current = row.innings_number === lastInnings ? 'Current innings' : `Innings ${row.innings_number}`;
      facts.push({
        id: `innings-${row.innings_number}`,
        text: `${current} (${row.innings_number}): ${row.batting_team_name} have scored ${row.total_runs} runs for ${row.wickets} wickets in ${formatOvers(Number(row.legal_balls))} overs; run rate ${row.current_run_rate}.`,
      });
    }

    for (const row of overs.rows) {
      facts.push({
        id: `over-${row.innings_number}-${row.over_number}`,
        text: `Innings ${row.innings_number}, over ${row.over_number}: ${row.total_runs} total runs from ${row.legal_balls} legal deliveries, with ${row.wickets} wickets.`,
      });
    }

    if (players.rows.length > 0) {
      facts.push({
        id: 'players',
        text: `Players recorded in deliveries: ${players.rows.map((row) => row.player).join(', ')}.`,
      });
    }

    const batterRows = playerStats.rows.filter((row) => row.player_role === 'batter');
    for (const [index, row] of batterRows.entries()) {
      facts.push({
        id: `batter-${row.innings_number}-${index}`,
        text: `Innings ${row.innings_number}: ${row.player} scored ${row.runs} batter runs.`,
      });
    }

    for (const inningsNumber of innings.rows.map((row) => Number(row.innings_number))) {
      const topScorer = batterRows
        .filter((row) => Number(row.innings_number) === inningsNumber)
        .sort((left, right) =>
          Number(right.runs) - Number(left.runs) ||
          left.player.localeCompare(right.player))[0];
      if (topScorer) {
        facts.push({
          id: `top-scorer-${inningsNumber}`,
          text: `Top scorer in innings ${inningsNumber}: ${topScorer.player} scored ${topScorer.runs} batter runs.`,
        });
      }
    }

    const runsByBatter = new Map();
    for (const row of batterRows) {
      runsByBatter.set(
        row.player,
        (runsByBatter.get(row.player) ?? 0) + Number(row.runs),
      );
    }
    const matchTopScorer = [...runsByBatter.entries()]
      .sort(([nameA, runsA], [nameB, runsB]) => runsB - runsA || nameA.localeCompare(nameB))[0];
    if (matchTopScorer) {
      facts.push({
        id: 'top-scorer-match',
        text: `Top scorer across the match so far: ${matchTopScorer[0]} scored ${matchTopScorer[1]} batter runs.`,
      });
    }

    const bowlerRows = playerStats.rows.filter((row) => row.player_role === 'bowler');
    for (const [index, row] of bowlerRows.entries()) {
      const wickets = Number(row.wickets);
      const wicketText = wickets === 1 ? '1 wicket' : `${wickets} wickets`;
      facts.push({
        id: `bowler-${row.innings_number}-${index}`,
        text: `Innings ${row.innings_number}: ${row.player} took ${wicketText} and conceded ${row.runs_conceded} runs in ${formatOvers(Number(row.legal_balls))} overs.`,
      });
    }

    for (const row of deliveries.rows) {
      facts.push({ id: `ball-${row.seq}`, text: deliveryFact(row) });
    }

    await client.query('COMMIT');
    transactionStarted = false;
    return facts;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Could not load match facts or roll back its transaction',
        );
      }
    }
    throw error;
  } finally {
    client.release();
  }
}
