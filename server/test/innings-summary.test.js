import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getInningsSummaryFacts,
  getInningsSummaryRecord,
} from '../src/repositories/innings-summary.js';
import {
  generateAndPersistInningsSummary,
  scheduleInningsSummary,
} from '../src/services/innings-summary.js';

const deliveries = [
  {
    seq: '1',
    over_number: 1,
    ball_number: 1,
    batter: 'Batter A',
    bowler: 'Bowler X',
    batter_runs: 4,
    extras: { type: null, runs: 0 },
    total_runs: 4,
    wickets: 0,
    is_legal: true,
  },
  {
    seq: '2',
    over_number: 1,
    ball_number: 2,
    batter: 'Batter A',
    bowler: 'Bowler Y',
    batter_runs: 1,
    extras: { type: 'bye', runs: 1 },
    total_runs: 2,
    wickets: 0,
    is_legal: true,
  },
  {
    seq: '3',
    over_number: 1,
    ball_number: 3,
    batter: 'Batter B',
    bowler: 'Bowler Y',
    batter_runs: 6,
    extras: { type: null, runs: 0 },
    total_runs: 6,
    wickets: 0,
    is_legal: true,
  },
  {
    seq: '4',
    over_number: 1,
    ball_number: 4,
    batter: 'Batter B',
    bowler: 'Bowler Y',
    batter_runs: 0,
    extras: { type: null, runs: 0 },
    total_runs: 0,
    wickets: 1,
    is_legal: true,
  },
  {
    seq: '5',
    over_number: 1,
    ball_number: 5,
    batter: 'Batter A',
    bowler: 'Bowler Y',
    batter_runs: 0,
    extras: { type: 'wide', runs: 2 },
    total_runs: 2,
    wickets: 0,
    is_legal: false,
  },
];

function summaryClient() {
  const calls = [];
  let released = false;
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql.includes('SELECT id FROM matches')) {
        return { rowCount: 1, rows: [{ id: '12' }] };
      }
      if (sql.includes('FROM match_innings')) {
        return {
          rowCount: 1,
          rows: [{
            innings_number: 1,
            batting_team_name: 'Falcons',
            bowling_team_name: 'Tigers',
            completed: true,
            summary: null,
          }],
        };
      }
      if (sql.includes('FROM balls')) {
        return { rowCount: deliveries.length, rows: deliveries };
      }
      return { rowCount: 0, rows: [] };
    },
    release() {
      released = true;
    },
  };
  return { client, calls, wasReleased: () => released };
}

test('innings statistics and highlight candidates use persisted deliveries', async () => {
  const { client, calls, wasReleased } = summaryClient();
  const result = await getInningsSummaryFacts('12', 1, {
    connect: async () => client,
  });

  assert.equal(result.statistics.totalRuns, 14);
  assert.equal(result.statistics.wickets, 1);
  assert.equal(result.statistics.oversPlayed, '0.4');
  assert.deepEqual(result.statistics.topScoringBatter, {
    name: 'Batter B',
    runs: 6,
  });
  assert.deepEqual(result.statistics.bestBowling, {
    name: 'Bowler Y',
    wickets: 1,
    runsConceded: 9,
    overs: '0.3',
  });
  assert.equal(result.candidates.length, deliveries.length);
  assert.ok(result.candidates.some((candidate) =>
    candidate.id === 'delivery-5' && candidate.text.includes('2 wide extra runs')));
  assert.match(calls[0], /REPEATABLE READ READ ONLY/);
  assert.equal(calls.at(-1), 'COMMIT');
  assert.equal(wasReleased(), true);
});

test('summary saves exactly three database-built highlights selected by Gemini', async () => {
  const statistics = {
    innings: 1,
    battingTeam: 'Falcons',
    bowlingTeam: 'Tigers',
    totalRuns: 14,
    wickets: 1,
    oversPlayed: '0.4',
    topScoringBatter: { name: 'Batter B', runs: 6 },
    bestBowling: { name: 'Bowler Y', wickets: 1, runsConceded: 9, overs: '0.3' },
  };
  const candidates = [
    { id: 'delivery-1', text: 'Over 1.1: Batter A scored four.' },
    { id: 'delivery-3', text: 'Over 1.3: Batter B scored six.' },
    { id: 'delivery-4', text: 'Over 1.4: a wicket was recorded.' },
  ];
  let saved;
  const result = await generateAndPersistInningsSummary('12', 1, {
    loadFacts: async () => ({
      matchExists: true,
      inningsExists: true,
      completed: true,
      statistics,
      candidates,
    }),
    generate: async (prompt, options) => {
      const request = JSON.parse(prompt);
      assert.deepEqual(request.statistics, statistics);
      assert.deepEqual(request.highlightCandidates, candidates);
      assert.deepEqual(options.responseSchema.required, ['highlightIds']);
      return {
        text: JSON.stringify({
          highlightIds: ['delivery-1', 'delivery-3', 'delivery-4'],
        }),
      };
    },
    save: async (matchId, innings, summary) => {
      saved = { matchId, innings, summary };
      return true;
    },
  });

  assert.deepEqual(result, {
    ...statistics,
    highlights: candidates.map((candidate) => candidate.text),
  });
  assert.deepEqual(saved, { matchId: '12', innings: 1, summary: result });
});

test('invalid or duplicate Gemini highlight IDs are rejected and never stored', async () => {
  for (const highlightIds of [
    ['delivery-1', 'delivery-1', 'top-scoring-batter'],
    ['delivery-1', 'unknown', 'best-bowling'],
    ['delivery-1', 'best-bowling'],
  ]) {
    let saved = false;
    await assert.rejects(
      generateAndPersistInningsSummary('12', 1, {
        loadFacts: async () => ({
          matchExists: true,
          inningsExists: true,
          completed: true,
          statistics: {},
          candidates: [
            { id: 'delivery-1', text: 'First persisted delivery.' },
            { id: 'delivery-2', text: 'Second persisted delivery.' },
            { id: 'delivery-3', text: 'Third persisted delivery.' },
          ],
        }),
        generate: async () => ({ text: JSON.stringify({ highlightIds }) }),
        save: async () => { saved = true; return true; },
      }),
      /three|unknown/i,
    );
    assert.equal(saved, false);
  }
});

test('summary work is scheduled asynchronously and existing summaries are reused', async () => {
  let scheduled;
  let called = false;
  scheduleInningsSummary('12', 1, {
    schedule: (callback) => { scheduled = callback; },
    run: async () => { called = true; },
  });
  assert.equal(called, false);
  scheduled();
  assert.equal(called, true);

  const storedSummary = { innings: 1, highlights: ['a', 'b', 'c'] };
  const reused = await generateAndPersistInningsSummary('12', 1, {
    loadFacts: async () => ({
      matchExists: true,
      inningsExists: true,
      completed: true,
      summary: storedSummary,
    }),
    generate: async () => assert.fail('Gemini should not run for a stored summary'),
  });
  assert.equal(reused, storedSummary);
});

test('summary endpoint repository returns stored summary availability state', async () => {
  const result = await getInningsSummaryRecord('12', 1, {
    query: async () => ({
      rowCount: 1,
      rows: [{
        match_id: '12',
        innings_number: 1,
        completed: true,
        summary: null,
      }],
    }),
  });
  assert.deepEqual(result, {
    matchExists: true,
    inningsExists: true,
    completed: true,
    summary: null,
  });

  const missingMatch = await getInningsSummaryRecord('404', 1, {
    query: async () => ({ rowCount: 0, rows: [] }),
  });
  assert.deepEqual(missingMatch, { matchExists: false });

  const missingInnings = await getInningsSummaryRecord('12', 2, {
    query: async () => ({
      rowCount: 1,
      rows: [{ match_id: '12', innings_number: null }],
    }),
  });
  assert.deepEqual(missingInnings, {
    matchExists: true,
    inningsExists: false,
  });
});
