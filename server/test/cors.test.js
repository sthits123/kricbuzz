import test from 'node:test';
import assert from 'node:assert/strict';
import { createCorsMiddleware } from '../src/middleware/cors.js';

function invoke(middleware, { method = 'GET', origin } = {}) {
  const headers = {};
  const result = { headers, statusCode: 200, ended: false, continued: false };
  const req = { method, get: (name) => name === 'origin' ? origin : undefined };
  const res = {
    setHeader: (name, value) => { headers[name] = value; },
    status(code) { result.statusCode = code; return this; },
    end() { result.ended = true; return this; },
  };
  middleware(req, res, () => { result.continued = true; });
  return result;
}

test('CORS allows the configured frontend and handles preflight requests', () => {
  const middleware = createCorsMiddleware(['https://kricbuzz.example']);
  const result = invoke(middleware, {
    method: 'OPTIONS',
    origin: 'https://kricbuzz.example',
  });

  assert.equal(result.statusCode, 204);
  assert.equal(result.headers['Access-Control-Allow-Origin'], 'https://kricbuzz.example');
  assert.equal(result.headers['Access-Control-Allow-Headers'], 'Authorization, Content-Type');
  assert.equal(result.ended, true);
  assert.equal(result.continued, false);
});

test('CORS does not allow unlisted origins', () => {
  const middleware = createCorsMiddleware(['https://kricbuzz.example']);
  const result = invoke(middleware, { origin: 'https://other.example' });

  assert.equal(result.headers['Access-Control-Allow-Origin'], undefined);
  assert.equal(result.continued, true);
});

test('CORS rejects preflight requests from unlisted origins', () => {
  const middleware = createCorsMiddleware(['https://kricbuzz.example']);
  const result = invoke(middleware, {
    method: 'OPTIONS',
    origin: 'https://other.example',
  });

  assert.equal(result.statusCode, 403);
  assert.equal(result.ended, true);
});
