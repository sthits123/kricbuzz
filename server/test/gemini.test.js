import test from 'node:test';
import assert from 'node:assert/strict';
import { generateGeminiText } from '../src/gemini/client.js';

test('Gemini sends the configured model and parses generated text', async () => {
  let request;
  const result = await generateGeminiText('hello', {
    apiKey: 'test-secret',
    model: 'gemini-test-model',
    systemInstruction: 'Be brief.',
    responseSchema: { type: 'OBJECT', properties: { answer: { type: 'STRING' } } },
    fetchImpl: async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: '{"answer":"ok"}' }] } }] }),
      };
    },
  });

  assert.match(request.url, /models\/gemini-test-model:generateContent$/);
  assert.equal(request.options.headers['x-goog-api-key'], 'test-secret');
  assert.equal(JSON.parse(request.options.body).generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(result, { blocked: false, text: '{"answer":"ok"}' });
});

test('Gemini provider errors retain status and redact the configured key', async () => {
  await assert.rejects(
    generateGeminiText('hello', {
      apiKey: 'test-secret',
      model: 'missing-model',
      fetchImpl: async () => ({
        ok: false,
        status: 404,
        json: async () => ({
          error: {
            status: 'NOT_FOUND',
            message: 'Model missing-model cannot use key test-secret',
          },
        }),
      }),
    }),
    (error) => {
      assert.equal(error.status, 404);
      assert.equal(error.providerCode, 'NOT_FOUND');
      assert.match(error.message, /HTTP 404 - NOT_FOUND/);
      assert.doesNotMatch(error.message, /test-secret/);
      assert.match(error.message, /\[redacted\]/);
      return true;
    },
  );
});

test('Gemini retries transient provider outages and succeeds when capacity returns', async () => {
  let attempts = 0;
  const delays = [];
  const result = await generateGeminiText('hello', {
    apiKey: 'test-secret',
    model: 'gemini-test-model',
    retryDelaysMs: [10, 20],
    waitImpl: async (milliseconds) => delays.push(milliseconds),
    fetchImpl: async () => {
      attempts += 1;
      if (attempts < 3) {
        return {
          ok: false,
          status: 503,
          json: async () => ({ error: { status: 'UNAVAILABLE', message: 'Busy' } }),
        };
      }
      return {
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: 'ready' }] } }] }),
      };
    },
  });

  assert.equal(attempts, 3);
  assert.deepEqual(delays, [10, 20]);
  assert.deepEqual(result, { blocked: false, text: 'ready' });
});

test('Gemini stops after bounded transient retries and reports the attempt count', async () => {
  let attempts = 0;
  await assert.rejects(
    generateGeminiText('hello', {
      apiKey: 'test-secret',
      model: 'gemini-test-model',
      fallbackModel: null,
      retryDelaysMs: [10, 20],
      waitImpl: async () => {},
      fetchImpl: async () => {
        attempts += 1;
        return {
          ok: false,
          status: 503,
          json: async () => ({ error: { status: 'UNAVAILABLE', message: 'Busy' } }),
        };
      },
    }),
    (error) => {
      assert.equal(error.status, 503);
      assert.equal(error.attempts, 3);
      assert.match(error.message, /UNAVAILABLE/);
      return true;
    },
  );
  assert.equal(attempts, 3);
});

test('Gemini uses the fallback model after primary capacity retries are exhausted', async () => {
  const requestedModels = [];
  const result = await generateGeminiText('hello', {
    apiKey: 'test-secret',
    model: 'primary-model',
    fallbackModel: 'fallback-model',
    retryDelaysMs: [10, 20],
    waitImpl: async () => {},
    fetchImpl: async (url) => {
      requestedModels.push(url.match(/models\/([^:]+)/)?.[1]);
      if (requestedModels.length < 4) {
        return {
          ok: false,
          status: 503,
          json: async () => ({ error: { status: 'UNAVAILABLE', message: 'Busy' } }),
        };
      }
      return {
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: 'ready' }] } }] }),
      };
    },
  });

  assert.deepEqual(requestedModels, [
    'primary-model', 'primary-model', 'primary-model', 'fallback-model',
  ]);
  assert.deepEqual(result, { blocked: false, text: 'ready' });
});

test('Gemini safety finish reasons are returned as blocked responses', async () => {
  const result = await generateGeminiText('hello', {
    apiKey: 'test-secret',
    model: 'gemini-test-model',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ candidates: [{ finishReason: 'SAFETY' }] }),
    }),
  });

  assert.deepEqual(result, { blocked: true, text: '' });
});
