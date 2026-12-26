import test from 'node:test';
import assert from 'node:assert/strict';
import { persistDelivery, predictionPoints } from '../src/repositories/matches.js';
import {
  createPrediction,
  PredictionError,
} from '../src/repositories/predictions.js';

function makePredictionDb({ started = false, insertError } = {}) {
  const calls = [];
  let released = false;
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('FROM matches')) {
        return {
          rowCount: 1,
          rows: [{ overs: 20, status: 'simulating' }],
        };
      }
      if (sql.includes('FROM match_innings')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('SELECT EXISTS')) {
        return { rowCount: 1, rows: [{ started }] };
      }
      if (sql.includes('INSERT INTO predictions')) {
        if (insertError) throw insertError;
        return {
          rowCount: 1,
          rows: [{ id: '7', innings_number: 1, over_number: 5, bucket: '6-10' }],
        };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {
      released = true;
    },
  };
  return {
    db: { connect: async () => client },
    calls,
    wasReleased: () => released,
  };
}

const prediction = { innings: 1, over: 5, bucket: '6-10' };

test('fans can submit predictions before an over starts', async () => {
  const { db, calls, wasReleased } = makePredictionDb();

  const result = await createPrediction('4', '12', prediction, db);

  assert.equal(result.bucket, '6-10');
  assert.equal(calls.at(-1).sql, 'COMMIT');
  assert.equal(wasReleased(), true);
});

test('predictions are locked after the first delivery starts an over', async () => {
  const { db, calls, wasReleased } = makePredictionDb({ started: true });

  await assert.rejects(
    createPrediction('4', '12', prediction, db),
    (error) => error instanceof PredictionError && error.status === 409,
  );

  assert.match(calls[1].sql, /FOR UPDATE/);
  assert.equal(calls.some(({ sql }) => sql.includes('INSERT INTO predictions')), false);
  assert.equal(calls.at(-1).sql, 'ROLLBACK');
  assert.equal(wasReleased(), true);
});

test('database uniqueness rejects a duplicate fan prediction', async () => {
  const duplicate = Object.assign(new Error('duplicate key'), { code: '23505' });
  const { db, calls } = makePredictionDb({ insertError: duplicate });

  await assert.rejects(
    createPrediction('4', '12', prediction, db),
    (error) => error instanceof PredictionError && error.status === 409,
  );

  assert.equal(calls.at(-1).sql, 'ROLLBACK');
});

test('prediction scoring awards exact, adjacent, and non-adjacent buckets', () => {
  assert.equal(predictionPoints('11+', 14), 10);
  assert.equal(predictionPoints('6-10', 14), 3);
  assert.equal(predictionPoints('0-5', 14), 0);
  assert.equal(predictionPoints('6-10', 8), 10);
  assert.equal(predictionPoints('0-5', 8), 3);
});

test('completed overs are scored from persisted total runs including extras', async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('UPDATE matches')) {
        return { rowCount: 1, rows: [{ seq: '6' }] };
      }
      if (sql.includes('COUNT(*) FILTER')) {
        return { rowCount: 1, rows: [{ legal_balls: 6, total_runs: 14 }] };
      }
      return { rowCount: 1, rows: [] };
    },
  };

  await persistDelivery(client, '12', '34', {
    innings: 1,
    overNumber: 1,
    ballNumber: 6,
    batter: 'Batter',
    bowler: 'Bowler',
    batterRuns: 0,
    extras: { type: 'bye', runs: 2 },
    totalRuns: 2,
    wickets: 0,
    isLegal: true,
  }, {
    totalRuns: 14,
    wickets: 0,
    legalBalls: 6,
    overs: 1,
    currentRunRate: 14,
    completed: false,
  });

  const overTotalQuery = calls.find(({ sql }) => sql.includes('COUNT(*) FILTER'));
  const scoringUpdate = calls.find(({ sql }) => sql.includes('UPDATE predictions'));
  assert.match(overTotalQuery.sql, /SUM\(total_runs\)/);
  assert.deepEqual(scoringUpdate.values, [
    14, '0-5', 0, '6-10', 3, '11+', 10, '12', 1, 1,
  ]);
  assert.equal(calls.at(-1).sql, 'COMMIT');
});
