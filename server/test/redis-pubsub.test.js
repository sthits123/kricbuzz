import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { MatchEventBridge } from '../src/events/redis-pubsub.js';
import { MatchDeliveryHub } from '../src/websocket/hub.js';
import { attachMatchClient } from '../src/websocket/connections.js';

class FakeRedisBroker {
  constructor() {
    this.subscribers = new Map();
  }

  subscribe(channel, listener) {
    const listeners = this.subscribers.get(channel) ?? new Set();
    listeners.add(listener);
    this.subscribers.set(channel, listeners);
  }

  publish(channel, message) {
    for (const listener of this.subscribers.get(channel) ?? []) {
      listener(message, channel);
    }
    return this.subscribers.get(channel)?.size ?? 0;
  }
}

class FakeRedisClient extends EventEmitter {
  constructor(broker) {
    super();
    this.broker = broker;
    this.isOpen = false;
    this.isReady = false;
  }

  async connect() {
    this.isOpen = true;
    this.isReady = true;
  }

  async subscribe(channel, listener) {
    this.broker.subscribe(channel, listener);
  }

  async publish(channel, message) {
    return this.broker.publish(channel, message);
  }

  async quit() {
    this.isOpen = false;
    this.isReady = false;
  }
}

function fakeSocket() {
  const socket = new EventEmitter();
  socket.readyState = 1;
  socket.messages = [];
  socket.send = (message) => socket.messages.push(JSON.parse(message));
  socket.close = () => {
    socket.readyState = 3;
    socket.emit('close');
  };
  return socket;
}

function makeInstance(broker, instanceId) {
  const events = new EventEmitter();
  const hub = new MatchDeliveryHub(events);
  const bridge = new MatchEventBridge({
    publisher: new FakeRedisClient(broker),
    subscriber: new FakeRedisClient(broker),
    events,
    hub,
    instanceId,
    eventChannel: 'test:matches',
    log: { warn() {} },
  });
  return { events, hub, bridge };
}

test('two instances distribute committed deliveries, commentary and chat without self-echo duplicates', async () => {
  const broker = new FakeRedisBroker();
  const first = makeInstance(broker, 'instance-a');
  const second = makeInstance(broker, 'instance-b');
  const firstSocket = fakeSocket();
  const secondSocket = fakeSocket();
  await Promise.all([first.bridge.start(), second.bridge.start()]);
  await Promise.all([
    attachMatchClient(firstSocket, '12', '0', {
      hub: first.hub,
      readBalls: async () => [],
    }),
    attachMatchClient(secondSocket, '12', '0', {
      hub: second.hub,
      readBalls: async () => [],
    }),
  ]);

  const ball = {
    innings: 1,
    over: 2,
    ball: 3,
    batter: 'Batter A',
    bowler: 'Bowler B',
    batterRuns: 0,
    extras: { type: null, runs: 0 },
    totalRuns: 0,
    wickets: 1,
    isLegal: true,
  };
  const score = { runs: 20, wickets: 2, overs: '1.3' };
  first.events.emit('committed', {
    matchId: '12',
    seq: '9',
    ball,
    score,
  });
  first.events.emit('commentary', {
    matchId: '12',
    seq: '9',
    commentary: 'A wicket falls.',
  });
  const chatMessage = {
    id: 'chat-1',
    user: 'Fan',
    text: 'What a moment!',
    createdAt: '2026-12-27T12:00:00.000Z',
  };
  first.events.emit('chat', { matchId: '12', message: chatMessage });

  for (const socket of [firstSocket, secondSocket]) {
    assert.deepEqual(socket.messages.map((message) => message.type), [
      'ball',
      'wicket',
      'commentary',
      'chat',
    ]);
  }
  assert.deepEqual(firstSocket.messages[0].score, score);
  assert.deepEqual(secondSocket.messages[1], {
    type: 'wicket',
    seq: 9,
    batter: 'Batter A',
    bowler: 'Bowler B',
    innings: 1,
    over: 2,
    ball: 3,
    score,
  });
  assert.deepEqual(firstSocket.messages.at(-1), {
    type: 'chat',
    message: chatMessage,
  });

  await Promise.all([first.bridge.close(), second.bridge.close()]);
  first.hub.close();
  second.hub.close();
});

test('local delivery broadcasts continue when Redis is disconnected', async () => {
  const broker = new FakeRedisBroker();
  const instance = makeInstance(broker, 'instance-a');
  const socket = fakeSocket();
  await instance.bridge.start();
  await attachMatchClient(socket, '12', '0', {
    hub: instance.hub,
    readBalls: async () => [],
  });
  instance.bridge.publisher.isReady = false;

  instance.events.emit('committed', {
    matchId: '12',
    seq: '1',
    ball: {
      innings: 1,
      over: 1,
      ball: 1,
      batter: 'Batter A',
      bowler: 'Bowler B',
      batterRuns: 1,
      extras: { type: null, runs: 0 },
      totalRuns: 1,
      wickets: 0,
      isLegal: true,
    },
    score: { runs: 1, wickets: 0, overs: '0.1' },
  });

  assert.deepEqual(socket.messages.map((message) => message.type), ['ball']);
  await instance.bridge.close();
  instance.hub.close();
});
