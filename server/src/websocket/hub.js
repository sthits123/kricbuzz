import { deliveryEvents } from '../events/delivery-bus.js';

function compareSequence(left, right) {
  const a = BigInt(left.seq);
  const b = BigInt(right.seq);
  return a < b ? -1 : a > b ? 1 : 0;
}

function messageFor(seq, ball, score) {
  const ballData = { ...ball };
  delete ballData.seq;
  const message = { type: 'ball', seq: Number(seq), ball: ballData };
  if (score) message.score = score;
  return message;
}

function wicketMessage(seq, ball, score) {
  return {
    type: 'wicket',
    seq: Number(seq),
    batter: ball.batter,
    bowler: ball.bowler,
    innings: ball.innings,
    over: ball.over,
    ball: ball.ball,
    score,
  };
}

export class MatchDeliveryHub {
  constructor(events = deliveryEvents) {
    this.clients = new Map();
    this.events = events;
    this.onCommitted = ({ matchId, seq, ball, score }) =>
      this.publish(matchId, seq, ball, score);
    this.onCommentary = ({ matchId, seq, commentary }) =>
      this.publishCommentary(matchId, seq, commentary);
    this.onChat = ({ matchId, message }) => this.publishChat(matchId, message);
    this.events.on('committed', this.onCommitted);
    this.events.on('commentary', this.onCommentary);
    this.events.on('chat', this.onChat);
  }

  subscribe(ws, matchId, since = '0') {
    const subscription = {
      ws,
      matchId: String(matchId),
      lastSeq: BigInt(since),
      replaying: true,
      buffer: new Map(),
      deferredMessages: [],
      closed: false,
    };
    const clients = this.clients.get(subscription.matchId) ?? new Set();
    clients.add(subscription);
    this.clients.set(subscription.matchId, clients);
    return subscription;
  }

  unsubscribe(subscription) {
    if (!subscription || subscription.closed) return;
    subscription.closed = true;
    subscription.buffer.clear();
    subscription.deferredMessages.length = 0;
    const clients = this.clients.get(subscription.matchId);
    clients?.delete(subscription);
    if (clients?.size === 0) this.clients.delete(subscription.matchId);
  }

  publish(matchId, seq, ball, score) {
    const message = messageFor(seq, ball, score);
    const clients = this.clients.get(String(matchId));
    if (!clients) return;

    for (const subscription of clients) {
      if (subscription.closed) continue;
      if (subscription.replaying) {
        subscription.buffer.set(String(seq), message);
      } else if (this.send(subscription, message) && Number(ball.wickets) > 0) {
        this.sendLive(subscription, wicketMessage(seq, ball, score));
      }
    }
  }

  publishChat(matchId, message) {
    const envelope = { type: 'chat', message };
    const clients = this.clients.get(String(matchId));
    if (!clients) return;

    for (const subscription of clients) {
      if (subscription.closed) continue;
      if (subscription.replaying) {
        subscription.deferredMessages.push(envelope);
      } else {
        this.sendLive(subscription, envelope);
      }
    }
  }

  publishCommentary(matchId, seq, commentary) {
    const message = { type: 'commentary', seq: Number(seq), commentary };
    const clients = this.clients.get(String(matchId));
    if (!clients) return;

    for (const subscription of clients) {
      if (subscription.closed) continue;
      if (subscription.replaying) {
        subscription.deferredMessages.push(message);
      } else {
        this.sendLive(subscription, message);
      }
    }
  }

  finishReplay(subscription, history) {
    if (subscription.closed) return;
    const messages = new Map();
    for (const ball of history) {
      if (BigInt(ball.seq) > subscription.lastSeq) {
        messages.set(String(ball.seq), messageFor(ball.seq, ball));
      }
    }
    for (const [seq, message] of subscription.buffer) {
      if (BigInt(seq) > subscription.lastSeq) messages.set(seq, message);
    }

    const ordered = [...messages.values()].sort(compareSequence);
    for (const message of ordered) {
      if (
        this.send(subscription, message) &&
        message.type === 'ball' &&
        Number(message.ball.wickets) > 0 &&
        message.score
      ) {
        this.sendLive(
          subscription,
          wicketMessage(message.seq, message.ball, message.score),
        );
      }
    }
    subscription.buffer.clear();
    subscription.replaying = false;
    const replayedCommentary = new Set(
      history.filter((ball) => ball.commentary).map((ball) => String(ball.seq)),
    );
    for (const message of subscription.deferredMessages) {
      if (message.type === 'commentary' && replayedCommentary.has(String(message.seq))) {
        continue;
      }
      this.sendLive(subscription, message);
    }
    subscription.deferredMessages.length = 0;
  }

  send(subscription, message) {
    if (subscription.closed) return false;
    if (BigInt(message.seq) <= subscription.lastSeq) return false;
    if (subscription.ws.readyState !== 1) {
      this.unsubscribe(subscription);
      return false;
    }
    try {
      subscription.ws.send(JSON.stringify(message));
      subscription.lastSeq = BigInt(message.seq);
      return true;
    } catch {
      this.unsubscribe(subscription);
      return false;
    }
  }

  sendLive(subscription, message) {
    if (subscription.closed) return;
    if (subscription.ws.readyState !== 1) {
      this.unsubscribe(subscription);
      return;
    }
    try {
      subscription.ws.send(JSON.stringify(message));
    } catch {
      this.unsubscribe(subscription);
    }
  }

  close() {
    this.events.off('committed', this.onCommitted);
    this.events.off('commentary', this.onCommentary);
    this.events.off('chat', this.onChat);
    for (const clients of this.clients.values()) {
      for (const subscription of clients) this.unsubscribe(subscription);
    }
  }
}

export const matchDeliveryHub = new MatchDeliveryHub();
