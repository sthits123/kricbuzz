import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateAndPersistCommentary,
  scheduleDeliveryCommentary,
} from '../src/services/commentary.js';

const delivery = {
  innings: 1,
  overNumber: 3,
  ballNumber: 2,
  batter: 'Batter A',
  bowler: 'Bowler B',
  batterRuns: 4,
  extras: { type: 'bye', runs: 1 },
  totalRuns: 5,
  wickets: 0,
  isLegal: true,
};

test('commentary uses delivery facts, persists, then publishes', async () => {
  const calls = [];
  const input = { matchId: '12', seq: '17', delivery };

  const result = await generateAndPersistCommentary(input, {
    generate: async (prompt, options) => {
      calls.push(['generate', JSON.parse(prompt), options]);
      return { text: '{"candidateId":"line-1"}' };
    },
    save: async (matchId, seq, text) => {
      calls.push(['save', matchId, seq, text]);
      return true;
    },
    publish: (matchId, seq, text) => calls.push(['publish', matchId, seq, text]),
  });

  assert.equal(
    result,
    'Over 3.2: Batter A faces Bowler B; 4 batter runs, 1 bye extra runs, no wicket, 5 total runs.',
  );
  assert.deepEqual(calls.map(([action]) => action), ['generate', 'save', 'publish']);
  assert.deepEqual(calls[0][1].facts, {
    batter: 'Batter A',
    bowler: 'Bowler B',
    over: 3,
    ball: 2,
    batterRuns: 4,
    extras: { type: 'bye', runs: 1 },
    totalRuns: 5,
    wickets: 0,
  });
  assert.deepEqual(calls[0][2].responseSchema.properties.candidateId.enum, ['line-1', 'line-2']);
  assert.equal(calls[1][3], result);
  assert.equal(calls[2][3], result);
});

test('commentary cannot add events outside server-built delivery options', async () => {
  const calls = [];
  await assert.rejects(
    generateAndPersistCommentary({ matchId: '12', seq: '17', delivery }, {
      generate: async () => ({ text: '{"candidateId":"invented-event"}' }),
      save: async () => calls.push('save'),
      publish: () => calls.push('publish'),
    }),
    /invalid commentary option/,
  );
  assert.deepEqual(calls, []);
});

test('commentary is not persisted or broadcast when generation fails', async () => {
  const calls = [];

  await assert.rejects(
    generateAndPersistCommentary({ matchId: '12', seq: '17', delivery }, {
      generate: async () => { throw new Error('Gemini unavailable'); },
      save: async () => calls.push('save'),
      publish: () => calls.push('publish'),
    }),
    /Gemini unavailable/,
  );

  assert.deepEqual(calls, []);
});

test('commentary work is scheduled without awaiting its result', () => {
  let scheduled;
  let started = false;

  scheduleDeliveryCommentary(
    { matchId: '12', seq: '17', delivery },
    {
      schedule: (callback) => { scheduled = callback; },
      run: async () => { started = true; },
    },
  );

  assert.equal(started, false);
  scheduled();
  assert.equal(started, true);
});
