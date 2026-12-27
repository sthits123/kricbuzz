import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatMessageSchema } from '../src/dtos/chat.js';
import { allowChatMessage } from '../src/middleware/chat-rate-limit.js';
import {
  moderateChatText,
  ModerationUnavailableError,
} from '../src/moderation/gemini.js';
import { persistChatMessage } from '../src/repositories/chat.js';
import { ChatError, sendChatMessage } from '../src/services/chat.js';

test('chat messages must contain 1 to 500 non-whitespace characters', () => {
  assert.equal(ChatMessageSchema.safeParse({ text: '   ' }).success, false);
  assert.equal(ChatMessageSchema.safeParse({ text: ' x ' }).data.text, 'x');
  assert.equal(ChatMessageSchema.safeParse({ text: 'x'.repeat(501) }).success, false);
});

test('database-backed chat rate limiting caps each user across backend instances', async () => {
  const calls = [];
  let count = 0;
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('SELECT COUNT(*)')) {
        return { rows: [{ count }] };
      }
      if (sql.includes('INSERT INTO chat_rate_limit_events')) {
        count += 1;
      }
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };
  const db = { connect: async () => client };

  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal(await allowChatMessage('4', db), true);
  }
  assert.equal(await allowChatMessage('4', db), false);
  assert.equal(count, 5);
  assert.equal(calls.filter(({ sql }) => sql.includes('pg_advisory_xact_lock')).length, 6);
  assert.ok(calls.some(({ sql }) => sql.includes("INTERVAL '10 seconds'")));
  assert.equal(calls.at(-1).sql, 'COMMIT');
});

test('rate-limited chat requests return 429 before moderation or persistence', async () => {
  let processed = false;

  await assert.rejects(
    sendChatMessage(
      { matchId: '12', userId: '4', text: 'Hello' },
      {
        exists: async () => true,
        rateLimiter: { allow: () => false },
        moderate: async () => { processed = true; return { allowed: true }; },
        persist: async () => { processed = true; },
        publishChat: () => { processed = true; },
      },
    ),
    (error) => error instanceof ChatError && error.status === 429,
  );
  assert.equal(processed, false);
});

test('messages for missing matches are not moderated or persisted', async () => {
  let processed = false;

  await assert.rejects(
    sendChatMessage(
      { matchId: '12', userId: '4', text: 'Hello' },
      {
        exists: async () => false,
        rateLimiter: { allow: () => { processed = true; return true; } },
        moderate: async () => { processed = true; return { allowed: true }; },
        persist: async () => { processed = true; },
        publishChat: () => { processed = true; },
      },
    ),
    (error) => error instanceof ChatError && error.status === 404,
  );
  assert.equal(processed, false);
});

test('moderation calls the configured Gemini API and parses its decision', async () => {
  let request;
  const result = await moderateChatText('What a brilliant six!', {
    apiKey: 'test-key',
    model: 'test-model',
    fetchImpl: async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '{"allowed":false}' }] } }],
        }),
      };
    },
  });

  assert.equal(result.allowed, false);
  assert.match(request.url, /test-model:generateContent$/);
  assert.equal(request.options.headers['x-goog-api-key'], 'test-key');
  assert.equal(
    JSON.parse(request.options.body).contents[0].parts[0].text,
    JSON.stringify({ message: 'What a brilliant six!' }),
  );
});

test('Gemini failures fail moderation closed', async () => {
  await assert.rejects(
    moderateChatText('hello', {
      apiKey: 'test-key',
      fetchImpl: async () => ({ ok: false }),
    }),
    ModerationUnavailableError,
  );
});

test('Gemini safety blocks are treated as moderation rejections', async () => {
  const result = await moderateChatText('unsafe message', {
    apiKey: 'test-key',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        promptFeedback: { blockReason: 'SAFETY' },
      }),
    }),
  });

  assert.deepEqual(result, { allowed: false });
});

test('rejected content is neither persisted nor broadcast', async () => {
  const calls = [];

  await assert.rejects(
    sendChatMessage(
      { matchId: '12', userId: '4', text: 'abusive message' },
      {
        exists: async () => true,
        rateLimiter: { allow: () => true },
        moderate: async () => ({ allowed: false }),
        persist: async () => calls.push('persist'),
        publishChat: () => calls.push('broadcast'),
      },
    ),
    (error) => error instanceof ChatError && error.status === 422,
  );

  assert.deepEqual(calls, []);
});

test('moderation API failure does not persist or broadcast a message', async () => {
  const calls = [];

  await assert.rejects(
    sendChatMessage(
      { matchId: '12', userId: '4', text: 'message' },
      {
        exists: async () => true,
        rateLimiter: { allow: () => true },
        moderate: async () => { throw new Error('Gemini unavailable'); },
        persist: async () => calls.push('persist'),
        publishChat: () => calls.push('broadcast'),
      },
    ),
    (error) => error instanceof ChatError && error.status === 503,
  );

  assert.deepEqual(calls, []);
});

test('accepted message is broadcast only after the database commit', async () => {
  const calls = [];
  const savedMessage = {
    id: '9',
    user: 'Fan',
    text: 'What a brilliant six!',
    createdAt: '2026-12-26T19:00:00.000Z',
  };

  const result = await sendChatMessage(
    { matchId: '12', userId: '4', text: savedMessage.text },
    {
      exists: async () => true,
      rateLimiter: { allow: () => true },
      moderate: async () => ({ allowed: true }),
      persist: async () => {
        calls.push('persisted');
        return savedMessage;
      },
      publishChat(matchId, message) {
        assert.equal(matchId, '12');
        assert.deepEqual(message, savedMessage);
        calls.push('broadcast');
      },
    },
  );

  assert.deepEqual(result, savedMessage);
  assert.deepEqual(calls, ['persisted', 'broadcast']);
});

test('chat repository commits before returning the persisted message', async () => {
  const calls = [];
  let released = false;
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('FROM matches')) {
        return { rowCount: 1, rows: [{ id: '12' }] };
      }
      if (sql.includes('FROM users')) {
        return { rowCount: 1, rows: [{ name: 'Fan' }] };
      }
      if (sql.includes('INSERT INTO match_chat_messages')) {
        return {
          rowCount: 1,
          rows: [{
            id: '9',
            text: 'Hello',
            created_at: new Date('2026-12-26T19:00:00.000Z'),
          }],
        };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {
      released = true;
    },
  };

  const message = await persistChatMessage('12', '4', 'Hello', {
    connect: async () => client,
  });

  assert.deepEqual(message, {
    id: '9',
    user: 'Fan',
    text: 'Hello',
    createdAt: '2026-12-26T19:00:00.000Z',
  });
  assert.equal(calls[0].sql, 'BEGIN');
  assert.match(calls[3].sql, /INSERT INTO match_chat_messages/);
  assert.equal(calls[4].sql, 'COMMIT');
  assert.equal(released, true);
});
