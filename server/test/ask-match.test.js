import test from 'node:test';
import assert from 'node:assert/strict';
import { getMatchFacts } from '../src/repositories/ask-match.js';
import {
  askMatch,
  AskMatchError,
  unavailableMatchAnswer,
} from '../src/services/ask-match.js';
import { AskMatchSchema } from '../src/dtos/ask-match.js';

const facts = [
  {
    id: 'innings-1',
    text: 'Current innings (1): Falcons have scored 120 runs for 3 wickets in 17.2 overs; run rate 6.92.',
  },
  { id: 'players', text: 'Players recorded in deliveries: Batter A, Bowler B.' },
];

test('Ask the Match validates non-empty bounded questions', () => {
  assert.equal(AskMatchSchema.safeParse({ question: '  ' }).success, false);
  assert.equal(
    AskMatchSchema.safeParse({ question: `${'x'.repeat(1001)}` }).success,
    false,
  );
  assert.equal(AskMatchSchema.safeParse({ question: ' score? ' }).data.question, 'score?');
});

test('factual answers are assembled only from database facts selected by Gemini', async () => {
  let prompt;
  const result = await askMatch('7', 'How many runs?', {
    loadFacts: async () => facts,
    generate: async (content, options) => {
      prompt = JSON.parse(content);
      assert.match(options.systemInstruction, /exclusive source of truth/);
      return { text: '{"available":true,"factIds":["innings-1"]}' };
    },
  });

  assert.deepEqual(prompt.facts, facts);
  assert.equal(result.answer, facts[0].text);
});

test('questions without database facts get an explicit unavailable answer', async () => {
  const result = await askMatch('7', 'What is the weather?', {
    loadFacts: async () => facts,
    generate: async () => ({ text: '{"available":false,"factIds":[]}' }),
  });

  assert.deepEqual(result, { answer: unavailableMatchAnswer });
});

test('Gemini cannot inject an answer using unknown fact identifiers', async () => {
  const result = await askMatch('7', 'Who won?', {
    loadFacts: async () => facts,
    generate: async () => ({ text: '{"available":true,"factIds":["outside-knowledge"]}' }),
  });

  assert.deepEqual(result, { answer: unavailableMatchAnswer });
});

test('Gemini failures return an explicit Ask the Match error', async () => {
  await assert.rejects(
    askMatch('7', 'What is the score?', {
      loadFacts: async () => facts,
      generate: async () => { throw new Error('Gemini unavailable'); },
    }),
    (error) => error instanceof AskMatchError && error.status === 503,
  );
});

test('missing matches are rejected before contacting Gemini', async () => {
  let calledGemini = false;
  await assert.rejects(
    askMatch('7', 'What is the score?', {
      loadFacts: async () => null,
      generate: async () => { calledGemini = true; },
    }),
    (error) => error instanceof AskMatchError && error.status === 404,
  );
  assert.equal(calledGemini, false);
});

test('match facts come from a consistent PostgreSQL snapshot', async () => {
  const calls = [];
  let released = false;
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql.includes('FROM matches')) {
        return {
          rowCount: 1,
          rows: [{
            team_a_name: 'Falcons',
            team_b_name: 'Tigers',
            overs: 20,
            status: 'simulating',
          }],
        };
      }
      if (sql.includes('FROM match_innings')) {
        return {
          rows: [{
            innings_number: 1,
            batting_team_name: 'Falcons',
            bowling_team_name: 'Tigers',
            total_runs: 12,
            wickets: 1,
            legal_balls: 6,
            current_run_rate: '12.00',
            completed: false,
          }],
        };
      }
      if (sql.includes('recorded_players')) {
        return { rows: [{ player: 'Batter A' }, { player: 'Bowler B' }] };
      }
      if (sql.includes('WITH batter_totals')) {
        return {
          rows: [
            {
              player_role: 'batter',
              innings_number: 1,
              player: 'Batter A',
              runs: 8,
            },
            {
              player_role: 'bowler',
              innings_number: 1,
              player: 'Bowler B',
              runs_conceded: 11,
              wickets: 1,
              legal_balls: 6,
            },
          ],
        };
      }
      if (sql.includes('GROUP BY innings_number')) {
        return {
          rows: [{
            innings_number: 1,
            over_number: 1,
            total_runs: 12,
            legal_balls: 6,
            wickets: 1,
          }],
        };
      }
      if (sql.includes('SELECT seq, innings_number')) {
        return {
          rows: [{
            seq: '6',
            innings_number: 1,
            over_number: 1,
            ball_number: 6,
            batter: 'Batter A',
            bowler: 'Bowler B',
            batter_runs: 4,
            extras: { type: 'bye', runs: 1 },
            total_runs: 5,
            wickets: 0,
          }],
        };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {
      released = true;
    },
  };

  const result = await getMatchFacts('7', { connect: async () => client });

  assert.match(calls[0], /REPEATABLE READ READ ONLY/);
  assert.ok(result.some((fact) => fact.text.includes('12 runs for 1 wickets')));
  assert.ok(result.some((fact) => fact.text.includes('12 total runs from 6 legal deliveries')));
  assert.ok(result.some((fact) =>
    fact.text === 'Top scorer in innings 1: Batter A scored 8 batter runs.'));
  assert.ok(result.some((fact) =>
    fact.text === 'Innings 1: Bowler B took 1 wicket and conceded 11 runs in 1.0 overs.'));
  assert.ok(result.some((fact) =>
    fact.text === 'Top scorer across the match so far: Batter A scored 8 batter runs.'));
  assert.ok(result.some((fact) => fact.text.includes('1 bye extra runs')));
  const deliveryQuery = calls.find((sql) => sql.includes('SELECT seq, innings_number'));
  assert.match(deliveryQuery, /ORDER BY seq/);
  assert.doesNotMatch(deliveryQuery, /LIMIT 30/);
  assert.equal(calls.at(-1), 'COMMIT');
  assert.equal(released, true);
});
