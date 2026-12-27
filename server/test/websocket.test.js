import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { MatchDeliveryHub } from '../src/websocket/hub.js';
import { attachMatchClient } from '../src/websocket/connections.js';

function fakeSocket() {
  const socket = new EventEmitter();
  socket.readyState = 1;
  socket.messages = [];
  socket.send = (message) => socket.messages.push(JSON.parse(message));
  socket.close = (code, reason) => {
    socket.closeCode = code;
    socket.closeReason = reason;
    socket.readyState = 3;
    socket.emit('close');
  };
  return socket;
}

const ball = (over, ballNumber) => ({
  innings: 1,
  over,
  ball: ballNumber,
  batter: 'Falcons Batter 1',
  bowler: 'Tigers Bowler 1',
  batterRuns: 1,
  extras: { type: null, runs: 0 },
  totalRuns: 1,
  wickets: 0,
  isLegal: true,
});

test('replay merges buffered live events in order without duplicates for multiple clients', async () => {
  const events = new EventEmitter();
  const hub = new MatchDeliveryHub(events);
  const first = fakeSocket();
  let finishFirstReplay;
  const firstReplay = attachMatchClient(first, '12', '0', {
    hub,
    readBalls: () => new Promise((resolve) => { finishFirstReplay = resolve; }),
  });

  events.emit('committed', { matchId: '12', seq: '2', ball: ball(1, 2) });
  finishFirstReplay([{ seq: 1, ...ball(1, 1) }, { seq: 2, ...ball(1, 2) }]);
  await firstReplay;
  assert.deepEqual(first.messages.map((message) => message.seq), [1, 2]);

  const reconnecting = fakeSocket();
  let finishReconnectReplay;
  const reconnectReplay = attachMatchClient(reconnecting, '12', '2', {
    hub,
    readBalls: () => new Promise((resolve) => { finishReconnectReplay = resolve; }),
  });
  events.emit('committed', { matchId: '12', seq: '3', ball: ball(1, 3) });
  finishReconnectReplay([{ seq: 3, ...ball(1, 3) }]);
  await reconnectReplay;

  events.emit('committed', { matchId: '12', seq: '4', ball: ball(1, 4) });
  assert.deepEqual(first.messages.map((message) => message.seq), [1, 2, 3, 4]);
  assert.deepEqual(reconnecting.messages.map((message) => message.seq), [3, 4]);
  assert.deepEqual(reconnecting.messages[0], {
    type: 'ball',
    seq: 3,
    ball: ball(1, 3),
  });

  first.emit('close');
  reconnecting.emit('close');
  assert.equal(hub.clients.has('12'), false);
  hub.close();
});

test('a disconnected client is removed from its match subscription', async () => {
  const events = new EventEmitter();
  const hub = new MatchDeliveryHub(events);
  const socket = fakeSocket();
  await attachMatchClient(socket, '12', '0', {
    hub,
    readBalls: async () => [],
  });
  assert.equal(hub.clients.get('12').size, 1);
  socket.emit('close');
  assert.equal(hub.clients.has('12'), false);
  hub.close();
});

test('chat messages are broadcast only to clients subscribed to that match', async () => {
  const events = new EventEmitter();
  const hub = new MatchDeliveryHub(events);
  const first = fakeSocket();
  const second = fakeSocket();
  const otherMatch = fakeSocket();
  await Promise.all([
    attachMatchClient(first, '12', '0', { hub, readBalls: async () => [] }),
    attachMatchClient(second, '12', '0', { hub, readBalls: async () => [] }),
    attachMatchClient(otherMatch, '13', '0', { hub, readBalls: async () => [] }),
  ]);
  const message = {
    id: '9',
    user: 'Fan',
    text: 'What a brilliant six!',
    createdAt: '2026-12-26T19:00:00.000Z',
  };

  hub.publishChat('12', message);

  assert.deepEqual(first.messages, [{ type: 'chat', message }]);
  assert.deepEqual(second.messages, [{ type: 'chat', message }]);
  assert.deepEqual(otherMatch.messages, []);
  hub.close();
});

test('chat messages arriving during replay are delivered after replay', async () => {
  const hub = new MatchDeliveryHub(new EventEmitter());
  const socket = fakeSocket();
  let finishReplay;
  const replay = attachMatchClient(socket, '12', '0', {
    hub,
    readBalls: () => new Promise((resolve) => { finishReplay = resolve; }),
  });
  const message = {
    id: '10',
    user: 'Fan',
    text: 'Nice over',
    createdAt: '2026-12-26T19:00:01.000Z',
  };

  hub.publishChat('12', message);
  finishReplay([{ seq: 1, ...ball(1, 1) }]);
  await replay;

  assert.deepEqual(socket.messages, [
    { type: 'ball', seq: 1, ball: ball(1, 1) },
    { type: 'chat', message },
  ]);
  hub.close();
});

test('generated commentary is sent to clients subscribed to its match', async () => {
  const hub = new MatchDeliveryHub(new EventEmitter());
  const socket = fakeSocket();
  await attachMatchClient(socket, '12', '0', {
    hub,
    readBalls: async () => [],
  });

  hub.publishCommentary('12', '7', 'Batter A finds the gap for four.');

  assert.deepEqual(socket.messages, [{
    type: 'commentary',
    seq: 7,
    commentary: 'Batter A finds the gap for four.',
  }]);
  hub.close();
});

test('a committed wicket broadcasts one dedicated event with the committed score', async () => {
  const events = new EventEmitter();
  const hub = new MatchDeliveryHub(events);
  const socket = fakeSocket();
  await attachMatchClient(socket, '12', '0', {
    hub,
    readBalls: async () => [],
  });
  const wicketBall = { ...ball(4, 2), wickets: 1 };
  const score = { runs: 38, wickets: 2, overs: '3.2' };
  const committed = {
    matchId: '12',
    seq: '20',
    ball: wicketBall,
    score,
  };

  events.emit('committed', committed);
  events.emit('committed', committed);

  assert.deepEqual(socket.messages, [
    { type: 'ball', seq: 20, ball: wicketBall, score },
    {
      type: 'wicket',
      seq: 20,
      batter: wicketBall.batter,
      bowler: wicketBall.bowler,
      innings: wicketBall.innings,
      over: wicketBall.over,
      ball: wicketBall.ball,
      score,
    },
  ]);
  hub.close();
});

test('wicket events produced while history is replaying remain ordered after the ball', async () => {
  const events = new EventEmitter();
  const hub = new MatchDeliveryHub(events);
  const socket = fakeSocket();
  let finishReplay;
  const replay = attachMatchClient(socket, '12', '0', {
    hub,
    readBalls: () => new Promise((resolve) => { finishReplay = resolve; }),
  });
  const wicketBall = { ...ball(2, 4), wickets: 1 };
  const score = { runs: 17, wickets: 1, overs: '1.4' };

  events.emit('committed', { matchId: '12', seq: '10', ball: wicketBall, score });
  finishReplay([]);
  await replay;

  assert.deepEqual(socket.messages.map((message) => message.type), ['ball', 'wicket']);
  assert.deepEqual(socket.messages[1].score, score);
  hub.close();
});
