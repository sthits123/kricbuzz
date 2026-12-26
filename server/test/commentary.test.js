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
      calls.push(['generate', JSON.parse(prompt), options.systemInstruction]);
      return { text: 'Batter A adds four batter runs, with a bye, off Bowler B.' };
    },
    save: async (matchId, seq, text) => {
      calls.push(['save', matchId, seq, text]);
      return true;
    },
    publish: (matchId, seq, text) => calls.push(['publish', matchId, seq, text]),
  });

  assert.equal(result, 'Batter A adds four batter runs, with a bye, off Bowler B.');
  assert.deepEqual(calls.map(([action]) => action), ['generate', 'save', 'publish']);
  assert.deepEqual(calls[0][1], {
    batter: 'Batter A',
    bowler: 'Bowler B',
    over: 3,
    ball: 2,
    batterRuns: 4,
    extras: { type: 'bye', runs: 1 },
    totalRuns: 5,
    wickets: 0,
  });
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
