import { pool } from '../database/connect.js';
import { logger } from '../logger/logger.js';
import { persistDelivery, toMatchBall } from '../repositories/matches.js';
import { emitCommittedDelivery } from '../events/delivery-bus.js';
import { scheduleDeliveryCommentary } from '../services/commentary.js';
import { scheduleInningsSummary } from '../services/innings-summary.js';
import { simulateInnings } from './engine.js';

const activeMatches = new Set();
const deliveryDelayMs = 10;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function persistInnings(client, match, number, batting, bowling) {
  const result = await client.query(
    `INSERT INTO match_innings (match_id, innings_number, batting_team_name, bowling_team_name)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [match.id, number, batting, bowling],
  );
  return result.rows[0].id;
}

async function runMatch(match) {
  let client;
  try {
    client = await pool.connect();
    const inningsTeams = [
      [match.team_a_name, match.team_b_name],
      [match.team_b_name, match.team_a_name],
    ];
    for (let i = 0; i < inningsTeams.length; i += 1) {
      const [batting, bowling] = inningsTeams[i];
      const inningsNumber = i + 1;
      const inningsId = await persistInnings(client, match, inningsNumber, batting, bowling);
      await simulateInnings({
        innings: inningsNumber,
        overs: match.overs,
        teams: { batting, bowling },
        onDelivery: async (delivery, state) => {
          const persisted = await persistDelivery(client, match.id, inningsId, delivery, state);
          emitCommittedDelivery(
            match.id,
            persisted.seq,
            toMatchBall(delivery),
            {
              runs: state.totalRuns,
              wickets: state.wickets,
              overs: `${Math.floor(state.legalBalls / 6)}.${state.legalBalls % 6}`,
            },
          );
          scheduleDeliveryCommentary({
            matchId: match.id,
            seq: persisted.seq,
            delivery,
          });
          if (state.completed) {
            scheduleInningsSummary(match.id, inningsNumber);
          }
          await delay(deliveryDelayMs);
        },
      });
    }
    await client.query("UPDATE matches SET status = 'completed' WHERE id = $1", [match.id]);
  } catch (error) {
    logger.error({ err: error, matchId: match.id }, 'Match simulation failed');
    await pool.query("UPDATE matches SET status = 'failed' WHERE id = $1", [match.id]).catch((statusError) => {
      logger.error({ err: statusError, matchId: match.id }, 'Could not record simulation failure');
    });
  } finally {
    client?.release();
    activeMatches.delete(String(match.id));
  }
}

export async function startMatchSimulation(matchId) {
  const id = String(matchId);
  if (!/^\d+$/.test(id) || BigInt(id) < 1n) {
    return { started: false, status: 400, message: 'Invalid match id' };
  }
  if (activeMatches.has(id)) {
    return { started: false, status: 409, message: 'Match simulation already running' };
  }

  const result = await pool.query(
    `UPDATE matches SET status = 'simulating'
      WHERE id = $1 AND status = 'scheduled'
      RETURNING id, team_a_name, team_b_name, overs`,
    [id],
  );
  if (result.rowCount === 0) {
    const existing = await pool.query('SELECT status FROM matches WHERE id = $1', [id]);
    if (existing.rowCount === 0) {
      return { started: false, status: 404, message: 'Match not found' };
    }
    return { started: false, status: 409, message: 'Match simulation already started' };
  }

  const match = result.rows[0];
  activeMatches.add(id);
  setImmediate(() => {
    runMatch(match).catch((error) => {
      logger.error({ err: error, matchId: match.id }, 'Unable to run match simulation');
      pool.query("UPDATE matches SET status = 'failed' WHERE id = $1", [match.id]).catch((statusError) => {
        logger.error({ err: statusError, matchId: match.id }, 'Could not record simulation failure');
      });
      activeMatches.delete(id);
    });
  });
  return { started: true, matchId: id };
}
