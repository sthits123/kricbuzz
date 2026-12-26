import test from 'node:test';
import assert from 'node:assert/strict';

const { applyDelivery, createDelivery, createInningsState, simulateInnings } =
  await import('../src/simulator/engine.js');

test('legal deliveries advance the ball count and update run rate', () => {
  const state = createInningsState(1, 2);
  const delivery = createDelivery(state, () => 0.4, { batting: 'Falcons', bowling: 'Tigers' });
  assert.equal(delivery.isLegal, true);
  assert.equal(delivery.ballNumber, 1);
  assert.equal(delivery.batter, 'Falcons Batter 1');
  applyDelivery(state, delivery);
  assert.equal(state.legalBalls, 1);
  assert.equal(state.totalRuns, delivery.totalRuns);
  assert.equal(state.currentRunRate, delivery.totalRuns * 6);
});

test('wides and no-balls add extras without advancing the legal ball count', () => {
  const state = createInningsState(1, 1);
  const wide = createDelivery(state, () => 0.86);
  assert.equal(wide.extras.type, 'wide');
  assert.equal(wide.isLegal, false);
  applyDelivery(state, wide);

  const noBall = createDelivery(state, () => 0.92);
  assert.equal(noBall.extras.type, 'no-ball');
  assert.equal(noBall.isLegal, false);
  assert.equal(noBall.ballNumber, 1);
  applyDelivery(state, noBall);
  assert.equal(state.legalBalls, 0);
  assert.equal(state.totalRuns, wide.totalRuns + noBall.totalRuns);
});

test('byes are extras on a legal delivery', () => {
  const state = createInningsState(1, 1);
  const bye = createDelivery(state, () => 0.95);
  assert.equal(bye.extras.type, 'bye');
  assert.equal(bye.batterRuns, 0);
  assert.equal(bye.isLegal, true);
  applyDelivery(state, bye);
  assert.equal(state.legalBalls, 1);
  assert.equal(state.totalRuns, bye.extras.runs);
});

test('a wicket delivery counts as legal and innings stop after ten wickets', async () => {
  const state = createInningsState(1, 20);
  const wicket = createDelivery(state, () => 0.99);
  assert.equal(wicket.wickets, 1);
  assert.equal(wicket.isLegal, true);
  applyDelivery(state, wicket);
  assert.equal(state.wickets, 1);
  assert.equal(state.legalBalls, 1);

  let events = 0;
  const innings = await simulateInnings({
    innings: 1,
    overs: 20,
    random: () => 0.99,
    onDelivery: () => { events += 1; },
  });
  assert.equal(innings.wickets, 10);
  assert.equal(innings.completed, true);
  assert.equal(innings.legalBalls, 10);
  assert.equal(events, 10);
});

test('innings stop when the configured legal overs are completed', async () => {
  let events = 0;
  const innings = await simulateInnings({
    innings: 2,
    overs: 1,
    random: () => 0,
    onDelivery: () => { events += 1; },
  });
  assert.equal(events, 6);
  assert.equal(innings.legalBalls, 6);
  assert.equal(innings.overs, 1);
  assert.equal(innings.completed, true);
});
