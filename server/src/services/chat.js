import { matchExists, persistChatMessage } from '../repositories/chat.js';
import { chatRateLimiter } from '../middleware/chat-rate-limit.js';
import { moderateChatText } from '../moderation/gemini.js';
import { emitChatMessage } from '../events/delivery-bus.js';

export class ChatError extends Error {
  constructor(status, message, options) {
    super(message, options);
    this.status = status;
  }
}

export async function sendChatMessage(
  { matchId, userId, text },
  {
    exists = matchExists,
    rateLimiter = chatRateLimiter,
    moderate = moderateChatText,
    persist = persistChatMessage,
    publishChat = emitChatMessage,
  } = {},
) {
  if (!(await exists(matchId))) {
    throw new ChatError(404, 'Match not found');
  }
  if (!(await rateLimiter.allow(userId))) {
    throw new ChatError(429, 'Chat rate limit exceeded');
  }

  let moderation;
  try {
    moderation = await moderate(text);
  } catch (error) {
    throw new ChatError(503, 'Message moderation is unavailable', { cause: error });
  }
  if (typeof moderation?.allowed !== 'boolean') {
    throw new ChatError(503, 'Message moderation is unavailable');
  }
  if (!moderation.allowed) {
    throw new ChatError(422, 'Message rejected by moderation');
  }

  const message = await persist(matchId, userId, text);
  if (!message) {
    throw new ChatError(404, 'Match not found');
  }
  publishChat(matchId, message);
  return message;
}
