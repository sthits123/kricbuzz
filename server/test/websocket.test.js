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
