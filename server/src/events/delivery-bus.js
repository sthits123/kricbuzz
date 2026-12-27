import { EventEmitter } from 'node:events';

export const deliveryEvents = new EventEmitter();
deliveryEvents.setMaxListeners(0);

export function emitCommittedDelivery(matchId, seq, ball, score) {
  deliveryEvents.emit('committed', {
    matchId: String(matchId),
    seq: String(seq),
    ball,
    score,
  });
}

export function emitDeliveryCommentary(matchId, seq, commentary) {
  deliveryEvents.emit('commentary', {
    matchId: String(matchId),
    seq: String(seq),
    commentary,
  });
}

export function emitChatMessage(matchId, message) {
  deliveryEvents.emit('chat', {
    matchId: String(matchId),
    message,
  });
}
