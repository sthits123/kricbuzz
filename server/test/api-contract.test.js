import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';

process.env.DATABASE_URL ??= 'postgres://localhost/kricbuzz_live_test';
process.env.JWT_SECRET ??= 'test-only-secret-that-is-at-least-32-characters';

const [{ createApp }, { createAuthToken }] = await Promise.all([
  import('../src/app.js'),
  import('../src/utils/jwt.js'),
]);

test('HTTP API keeps required paths and validation/auth response contracts', async () => {
  const server = createApp().listen(0);
  await once(server, 'listening');
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const fanToken = createAuthToken({
    id: '42',
    name: 'Fan User',
    email: 'fan@example.com',
    role: 'fan',
  });

  async function request(path, { method = 'GET', body, token } = {}) {
    return fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  }

  try {
    const health = await request('/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'ok' });

    for (const [path, body] of [
      ['/api/auth/signup', { email: 'not-an-email', password: 'x', name: '' }],
      ['/api/auth/login', { email: 'not-an-email', password: 'x' }],
    ]) {
      const response = await request(path, { method: 'POST', body });
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { message: 'Invalid input data' });
    }

    const invalidBalls = await request('/api/matches/not-a-match/balls');
    assert.equal(invalidBalls.status, 400);
    assert.deepEqual(await invalidBalls.json(), { message: 'Invalid match id' });

    const invalidLeaderboard = await request('/api/matches/not-a-match/leaderboard');
    assert.equal(invalidLeaderboard.status, 400);

    for (const path of [
      '/api/matches/1/predictions',
      '/api/matches/1/chat',
      '/api/matches/1/ask',
    ]) {
      const response = await request(path, { method: 'POST', body: {} });
      assert.equal(response.status, 401, path);
    }

    const fanSimulation = await request('/api/matches/1/simulate', {
      method: 'POST',
      token: fanToken,
    });
    assert.equal(fanSimulation.status, 403);
    assert.deepEqual(await fanSimulation.json(), { message: 'Forbidden' });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});
