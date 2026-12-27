import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgres://localhost/kricbuzz_live_test';
process.env.JWT_SECRET ??= 'test-only-secret-that-is-at-least-32-characters';

const [{ authenticate }, { authorize }, { createAuthToken }] = await Promise.all([
  import('../src/middleware/authenticate.js'),
  import('../src/middleware/authorize.js'),
  import('../src/utils/jwt.js'),
]);
const { RegisterSchema } = await import('../src/dtos/user.js');

function response() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test('authenticate attaches verified identity from a bearer token', () => {
  const req = {
    get: () => `Bearer ${createAuthToken({
      id: '42',
      name: 'Fan User',
      email: 'fan@example.com',
      role: 'fan',
    })}`,
  };
  const res = response();
  let calledNext = false;

  authenticate(req, res, () => {
    calledNext = true;
  });

  assert.equal(calledNext, true);
  assert.deepEqual(req.user, {
    id: '42',
    name: 'Fan User',
    email: 'fan@example.com',
    role: 'fan',
  });
});

test('authenticate rejects missing and invalid bearer tokens', () => {
  for (const authorization of [undefined, 'Bearer invalid-token']) {
    const req = { get: () => authorization };
    const res = response();

    authenticate(req, res, () => assert.fail('next must not be called'));

    assert.equal(res.statusCode, 401);
  }
});

test('authorize rejects fans and permits admins', () => {
  const fanResponse = response();
  authorize('admin')({ user: { role: 'fan' } }, fanResponse, () =>
    assert.fail('next must not be called for a fan'),
  );
  assert.equal(fanResponse.statusCode, 403);

  let calledNext = false;
  authorize('admin')({ user: { role: 'admin' } }, response(), () => {
    calledNext = true;
  });
  assert.equal(calledNext, true);
});

test('signup input cannot select an admin role', () => {
  const result = RegisterSchema.safeParse({
    email: 'fan@example.com',
    password: 'valid-password',
    name: 'Fan User',
    role: 'admin',
  });

  assert.equal(result.success, true);
  assert.equal('role' in result.data, false);
});
