import { randomUUID } from 'node:crypto';
import { createClient } from 'redis';
import { config } from '../config/config.js';
import { logger } from '../logger/logger.js';
import { deliveryEvents } from './delivery-bus.js';
import { matchDeliveryHub } from '../websocket/hub.js';

const channel = 'kricbuzz:match-events';
const supportedTypes = new Set(['delivery', 'commentary', 'chat']);

export class MatchEventBridge {
  constructor({
    publisher,
    subscriber,
    events = deliveryEvents,
    hub = matchDeliveryHub,
    instanceId = randomUUID(),
    eventChannel = channel,
    log = logger,
  }) {
    this.publisher = publisher;
    this.subscriber = subscriber;
    this.events = events;
    this.hub = hub;
    this.instanceId = instanceId;
    this.channel = eventChannel;
    this.log = log;
    this.started = false;
    this.closed = false;
    this.warnedPublisherUnavailable = false;

    this.onDelivery = (payload) => this.publish('delivery', payload);
    this.onCommentary = (payload) => this.publish('commentary', payload);
    this.onChat = (payload) => this.publish('chat', payload);
    this.onRedisMessage = (message) => this.receive(message);
    this.onRedisError = (error) => {
      this.log.warn({ err: error }, 'Redis Pub/Sub connection error');
    };
  }

  start() {
    if (this.started) return this.startPromise;
    this.started = true;
    this.events.on('committed', this.onDelivery);
    this.events.on('commentary', this.onCommentary);
    this.events.on('chat', this.onChat);
    this.publisher.on('error', this.onRedisError);
    this.subscriber.on('error', this.onRedisError);

    const publisherConnect = this.publisher.connect().catch((error) => {
      this.onRedisError(error);
    });
    const subscriberConnect = this.subscriber.connect()
      .then(async () => {
        if (!this.closed) {
          await this.subscriber.subscribe(this.channel, this.onRedisMessage);
        }
      })
      .catch((error) => {
        this.onRedisError(error);
      });

    this.startPromise = Promise.all([publisherConnect, subscriberConnect]);
    return this.startPromise;
  }

  publish(type, payload) {
    if (this.closed || !supportedTypes.has(type)) return;
    if (!this.publisher.isReady) {
      if (!this.warnedPublisherUnavailable) {
        this.log.warn({ eventType: type }, 'Redis unavailable; event remains local');
        this.warnedPublisherUnavailable = true;
      }
      return;
    }
    this.warnedPublisherUnavailable = false;

    try {
      const envelope = JSON.stringify({
        origin: this.instanceId,
        type,
        payload,
      });
      void this.publisher.publish(this.channel, envelope).catch((error) => {
        this.onRedisError(error);
      });
    } catch (error) {
      this.log.warn({ err: error, eventType: type }, 'Could not publish Redis event');
    }
  }

  receive(message) {
    if (this.closed) return;

    let envelope;
    try {
      envelope = JSON.parse(message);
    } catch (error) {
      this.log.warn({ err: error }, 'Ignoring malformed Redis event');
      return;
    }

    if (
      !envelope ||
      envelope.origin === this.instanceId ||
      !supportedTypes.has(envelope.type) ||
      typeof envelope.payload?.matchId !== 'string'
    ) {
      return;
    }

    const payload = envelope.payload;
    switch (envelope.type) {
      case 'delivery':
        if (
          !payload.ball ||
          !/^\d+$/.test(String(payload.seq)) ||
          typeof payload.ball !== 'object'
        ) {
          this.log.warn('Ignoring malformed Redis delivery event');
          return;
        }
        this.hub.publish(payload.matchId, payload.seq, payload.ball, payload.score);
        break;
      case 'commentary':
        if (
          !/^\d+$/.test(String(payload.seq)) ||
          typeof payload.commentary !== 'string'
        ) {
          this.log.warn('Ignoring malformed Redis commentary event');
          return;
        }
        this.hub.publishCommentary(
          payload.matchId,
          payload.seq,
          payload.commentary,
        );
        break;
      case 'chat':
        if (!payload.message || typeof payload.message !== 'object') {
          this.log.warn('Ignoring malformed Redis chat event');
          return;
        }
        this.hub.publishChat(payload.matchId, payload.message);
        break;
      default:
        break;
    }
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    this.events.off('committed', this.onDelivery);
    this.events.off('commentary', this.onCommentary);
    this.events.off('chat', this.onChat);
    this.publisher.off('error', this.onRedisError);
    this.subscriber.off('error', this.onRedisError);

    await Promise.allSettled([
      this.subscriber.isOpen ? this.subscriber.quit() : Promise.resolve(),
      this.publisher.isOpen ? this.publisher.quit() : Promise.resolve(),
    ]);
  }
}

export function createMatchEventBridge(options = {}) {
  const publisher = createClient({ url: config.redisUrl });
  const subscriber = publisher.duplicate();
  return new MatchEventBridge({ publisher, subscriber, ...options });
}
