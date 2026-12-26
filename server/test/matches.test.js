import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getMatchBalls,
  listMatches,
  persistDelivery,
  updateBallCommentary,
} from '../src/repositories/matches.js';

test('delivery sequence and scoreboard update commit in one transaction', async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('UPDATE matches')) {
        return { rowCount: 1, rows: [{ seq: '8' }] };
      }
      return { rowCount: 1, rows: [] };
    },
  };
  const delivery = {
    innings: 1,
    overNumber: 2,
    ballNumber: 1,
    batter: 'Falcons Batter 1',
    bowler: 'Tigers Bowler 2',
    batterRuns: 4,
    extras: { type: null, runs: 0 },
    totalRuns: 4,
    wickets: 0,
    isLegal: true,
  };
  const state = {
    totalRuns: 10,
    wickets: 1,
    legalBalls: 7,
    overs: 1.1,
    currentRunRate: 8.57,
    completed: false,
  };

  await persistDelivery(client, '12', '34', delivery, state);

  assert.equal(calls[0].sql, 'BEGIN');
  assert.match(calls[1].sql, /last_delivery_seq = last_delivery_seq \+ 1/);
  assert.match(calls[1].sql, /RETURNING last_delivery_seq AS seq/);
  assert.match(calls[2].sql, /INSERT INTO balls/);
  assert.equal(calls[2].values[1], '8');
  assert.match(calls[3].sql, /UPDATE match_innings/);
  assert.equal(calls[4].sql, 'COMMIT');
  assert.equal(calls.some(({ sql }) => /MAX\s*\(/i.test(sql)), false);
});

test('failed scoreboard update rolls the ball insert and sequence back', async () => {
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql.includes('UPDATE match_innings')) {
        throw new Error('scoreboard write failed');
      }
      if (sql.includes('UPDATE matches')) {
        return { rowCount: 1, rows: [{ seq: '1' }] };
      }
      return { rowCount: 1, rows: [] };
    },
  };

  await assert.rejects(
    persistDelivery(client, '12', '34', {
      innings: 1,
      overNumber: 1,
      ballNumber: 1,
      batter: 'Batter',
      bowler: 'Bowler',
      batterRuns: 0,
      extras: { type: null, runs: 0 },
      totalRuns: 0,
      wickets: 0,
      isLegal: true,
    }, {
      totalRuns: 0,
      wickets: 0,
      legalBalls: 1,
      overs: 0.1,
      currentRunRate: 0,
      completed: false,
    }),
    /scoreboard write failed/,
  );
  assert.equal(calls.at(-1), 'ROLLBACK');
  assert.equal(calls.includes('COMMIT'), false);
});

test('balls are fetched after since in ascending per-match sequence', async () => {
  const calls = [];
  const db = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (calls.length === 1) {
        return { rowCount: 1, rows: [{ id: '12' }] };
      }
      return {
        rowCount: 2,
        rows: [
          { seq: '4', innings_number: 1, over_number: 1, ball_number: 4 },
          { seq: '5', innings_number: 1, over_number: 1, ball_number: 5 },
        ],
      };
    },
  };

  const balls = await getMatchBalls('12', '3', db);

  assert.equal(calls[1].values[1], '3');
  assert.match(calls[1].sql, /seq > \$2/);
  assert.match(calls[1].sql, /ORDER BY seq ASC/);
  assert.deepEqual(balls.map((ball) => ball.seq), [4, 5]);
});

test('match list reports the current innings and remaining legal balls', async () => {
  const db = {
    async query() {
      return {
        rows: [{
          id: '12',
          team_a_name: 'Falcons',
          team_b_name: 'Tigers',
          overs: 10,
          status: 'simulating',
          innings_number: 2,
          batting_team_name: 'Tigers',
          bowling_team_name: 'Falcons',
          total_runs: 23,
          wickets: 2,
          legal_balls: 17,
          current_run_rate: '8.12',
          completed: false,
        }],
      };
    },
  };

  const [match] = await listMatches(db);

  assert.equal(match.currentInnings, 2);
  assert.deepEqual(match.scoreboard, {
    innings: 2,
    battingTeam: 'Tigers',
    bowlingTeam: 'Falcons',
    totalRuns: 23,
    wickets: 2,
    overs: '2.5',
    legalBalls: 17,
    ballsRemaining: 43,
    runRate: 8.12,
    completed: false,
  });
});

test('completed innings have no balls remaining even if overs remain', async () => {
  const [match] = await listMatches({
    async query() {
      return {
        rows: [{
          id: '12',
          team_a_name: 'Falcons',
          team_b_name: 'Tigers',
          overs: 10,
          status: 'simulating',
          innings_number: 1,
          batting_team_name: 'Falcons',
          bowling_team_name: 'Tigers',
          total_runs: 23,
          wickets: 10,
          legal_balls: 17,
          current_run_rate: '8.12',
          completed: true,
        }],
      };
    },
  });

  assert.equal(match.scoreboard.ballsRemaining, 0);
});

test('commentary is saved on its corresponding match delivery', async () => {
  let query;
  const updated = await updateBallCommentary('12', '17', 'Batter A scores four.', {
    async query(sql, values) {
      query = { sql, values };
      return { rowCount: 1 };
    },
  });

  assert.equal(updated, true);
  assert.match(query.sql, /UPDATE balls SET commentary/);
  assert.match(query.sql, /match_id = \$2 AND seq = \$3/);
  assert.deepEqual(query.values, ['Batter A scores four.', '12', '17']);
});
