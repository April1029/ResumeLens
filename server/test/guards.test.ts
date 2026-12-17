import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app';

console.log = () => {};
console.error = () => {};

const posting = async (url: string) => ({ url, source: 'page' as const, text: 'Posting', truncated: false });

test('access code: required on /api when set, except /api/health', async () => {
  const app = createApp({ rateLimitPerMin: 0, accessCode: 'lens-2027', fetchPosting: posting });
  assert.equal((await request(app).get('/api/health')).status, 200);
  const none = await request(app).post('/api/fetch-posting').send({ url: 'https://a.com/j' });
  assert.equal(none.status, 401);
  assert.equal(none.body.error.code, 'access_denied');
  assert.equal((await request(app).post('/api/fetch-posting').set('x-access-code', 'wrong').send({ url: 'https://a.com/j' })).status, 401);
  assert.equal((await request(app).post('/api/fetch-posting').set('x-access-code', 'lens-2027').send({ url: 'https://a.com/j' })).status, 200);
});

test('no access code configured: open', async () => {
  const app = createApp({ rateLimitPerMin: 0, fetchPosting: posting });
  assert.equal((await request(app).post('/api/fetch-posting').send({ url: 'https://a.com/j' })).status, 200);
});

test('CORS: allowed origin gets headers and preflight; others get none', async () => {
  const ext = 'chrome-extension://abcdefghijklmnop';
  const app = createApp({ rateLimitPerMin: 0, allowedOrigins: [ext], fetchPosting: posting });
  const pre = await request(app).options('/api/fetch-posting').set('origin', ext).set('access-control-request-method', 'POST');
  assert.equal(pre.status, 204);
  assert.equal(pre.headers['access-control-allow-origin'], ext);
  assert.match(pre.headers['access-control-allow-headers'], /x-access-code/);
  const ok = await request(app).post('/api/fetch-posting').set('origin', ext).send({ url: 'https://a.com/j' });
  assert.equal(ok.headers['access-control-allow-origin'], ext);
  const other = await request(app).post('/api/fetch-posting').set('origin', 'https://evil.example').send({ url: 'https://a.com/j' });
  assert.equal(other.headers['access-control-allow-origin'], undefined);
});

test('trust proxy: rate limit keys on the client IP from X-Forwarded-For', async () => {
  const app = createApp({ rateLimitPerMin: 1, trustProxy: 1, fetchPosting: posting });
  const send = (ip: string) => request(app).post('/api/fetch-posting').set('x-forwarded-for', ip).send({ url: 'https://a.com/j' });
  assert.equal((await send('1.1.1.1')).status, 200);
  assert.equal((await send('1.1.1.1')).status, 429);
  assert.equal((await send('2.2.2.2')).status, 200, 'a different client is not limited by the first');
});
