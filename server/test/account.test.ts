import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { MASTER_DOC, PARSED_FACTS } from '../../client/src/data/demo';
import { createApp } from '../src/app';
import { openDb, type Db } from '../src/db/index';

console.log = () => {};
console.error = () => {};

let db: Db;
let app: ReturnType<typeof createApp>;
before(async () => {
  // In-memory PGlite by default; TEST_DATABASE_URL runs the same tests against a real PostgreSQL (must be a throwaway database).
  db = await openDb(process.env.TEST_DATABASE_URL ? { url: process.env.TEST_DATABASE_URL } : {});
  app = createApp({ db, rateLimitPerMin: 0 });
});
after(() => db.close());

let n = 0;
const newUser = async (password = 'correct horse battery') => {
  const agent = request.agent(app);
  const email = `student${++n}@example.edu`;
  const res = await agent.post('/api/auth/signup').send({ email, password });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { agent, email, password, id: res.body.user.id as string };
};

const version = {
  id: 'v-job-1', name: 'Lumen Labs', kind: 'job' as const,
  doc: { ...MASTER_DOC, sections: [{ id: 'proj', title: 'Projects', entries: [{ id: 'p1', title: 'ClubHub', changedBy: 'S-3', bullets: [{ id: 'p1b1', text: 'Built REST endpoints', changedBy: 'S-1', original: 'Worked on backend' }] }] }] },
};
const session = {
  company: 'Lumen Labs', role: 'Intern', link: 'https://jobs.lever.co/lumen/1', postingText: 'We want Python.', baseVersionId: 'v-master',
  decisions: { 'S-1': { status: 'accepted' as const, confirmed: true } }, extraSuggestions: [], hidden: ['p4b2'], phase: 'review' as const,
  analysis: { suggestions: [], gaps: [{ reqId: 'R10', reframe: { possible: false, text: 'No cloud yet.' }, learn: 'Deploy a project to AWS free tier.' }], trims: [] },
};

// ---------- auth ----------
test('sign up sets an httpOnly, SameSite=Lax session cookie scoped to /api; /auth/me returns the user', async () => {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/signup').send({ email: '  New.Student@Example.edu ', password: 'long enough pw' });
  assert.equal(res.status, 201);
  assert.equal(res.body.user.email, 'new.student@example.edu');
  const cookie = String(res.headers['set-cookie']);
  assert.match(cookie, /rl_session=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Path=\/api/);
  assert.equal((await agent.get('/api/auth/me')).body.user.email, 'new.student@example.edu');
});

test('sign up: duplicate email (any case) is 409; weak password and bad email get messages for people', async () => {
  const { email } = await newUser();
  const dup = await request(app).post('/api/auth/signup').send({ email: email.toUpperCase(), password: 'another password' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.code, 'email_taken');
  const weak = await request(app).post('/api/auth/signup').send({ email: 'x@example.edu', password: 'short' });
  assert.deepEqual([weak.status, weak.body.error.message], [400, 'Use at least 8 characters.']);
  const bad = await request(app).post('/api/auth/signup').send({ email: 'not-an-email', password: 'long enough pw' });
  assert.equal(bad.body.error.message, 'Enter a valid email address.');
});

test('sign in: right password works; wrong password and unknown email get the same 401', async () => {
  const { email, password } = await newUser();
  const ok = await request(app).post('/api/auth/login').send({ email, password });
  assert.equal(ok.status, 200);
  assert.match(String(ok.headers['set-cookie']), /rl_session=/);
  const wrong = await request(app).post('/api/auth/login').send({ email, password: 'wrong password' });
  const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@example.edu', password: 'whatever pw' });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.body, unknown.body);
  assert.equal(wrong.body.error.code, 'invalid_credentials');
});

test('sign out ends the session', async () => {
  const { agent } = await newUser();
  assert.equal((await agent.post('/api/auth/logout')).status, 204);
  const me = await agent.get('/api/auth/me');
  assert.equal(me.status, 401);
  assert.equal(me.body.error.code, 'not_signed_in');
});

test('passwords and session tokens are never stored as-is', async () => {
  const { email, password, agent } = await newUser();
  const [u] = await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE email = $1', [email]);
  assert.match(u.password_hash, /^scrypt\$/);
  assert.ok(!u.password_hash.includes(password));
  const res = await agent.post('/api/auth/login').send({ email, password });
  const token = /rl_session=([^;]+)/.exec(String(res.headers['set-cookie']))![1];
  const rows = await db.query('SELECT 1 FROM sessions WHERE token_hash = $1', [token]);
  assert.equal(rows.length, 0);
});

test('an expired session is rejected', async () => {
  const { agent, id } = await newUser();
  await db.query("UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE user_id = $1", [id]);
  assert.equal((await agent.get('/api/auth/me')).status, 401);
});

test('data routes need a session', async () => {
  for (const [method, path] of [['get', '/api/me/data'], ['put', '/api/me/facts/P1'], ['delete', '/api/me/facts/P1'], ['get', '/api/me/export']] as const) {
    const res = await request(app)[method](path).send({});
    assert.equal(res.status, 401, path);
  }
});

// ---------- saved data ----------
test('save items one by one; load returns them in first-saved order; an update keeps its place', async () => {
  const { agent } = await newUser();
  assert.deepEqual((await agent.get('/api/me/data')).body, { facts: [], versions: [], applications: [], learning: [], session: null });
  for (const f of PARSED_FACTS.slice(0, 3)) assert.equal((await agent.put(`/api/me/facts/${f.id}`).send(f)).status, 200);
  const updated = { ...PARSED_FACTS[0], details: ['Edited by the user'] };
  await agent.put(`/api/me/facts/${updated.id}`).send(updated);
  const data = (await agent.get('/api/me/data')).body;
  assert.deepEqual(data.facts.map((f: { id: string }) => f.id), PARSED_FACTS.slice(0, 3).map((f) => f.id));
  assert.deepEqual(data.facts[0].details, ['Edited by the user']);
});

test('a saved tailored version comes back exactly, including changedBy and original', async () => {
  const { agent } = await newUser();
  await agent.put('/api/me/versions/v-job-1').send(version);
  assert.deepEqual((await agent.get('/api/me/data')).body.versions[0], version);
});

test('session is one item with id "current", including the saved analysis', async () => {
  const { agent } = await newUser();
  assert.equal((await agent.put('/api/me/session/other').send(session)).status, 400);
  assert.equal((await agent.put('/api/me/session/current').send(session)).status, 200);
  assert.deepEqual((await agent.get('/api/me/data')).body.session, session);
  await agent.delete('/api/me/session/current');
  assert.equal((await agent.get('/api/me/data')).body.session, null);
});

test('save checks: URL and body id must match; unknown kind is 404; invalid item is 400', async () => {
  const { agent } = await newUser();
  assert.equal((await agent.put('/api/me/facts/P9').send(PARSED_FACTS[0])).status, 400);
  assert.equal((await agent.put('/api/me/passwords/x').send({ id: 'x' })).status, 404);
  const bad = await agent.put('/api/me/applications/a1').send({ id: 'a1', company: 'X', role: 'Y', date: 'yesterday', versionName: 'M', status: 'applied' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error.message, /date/);
});

test('delete an item', async () => {
  const { agent } = await newUser();
  await agent.put('/api/me/learning/l1').send({ id: 'l1', reqShort: 'AWS', plan: 'Free tier tutorial' });
  assert.equal((await agent.delete('/api/me/learning/l1')).status, 204);
  assert.deepEqual((await agent.get('/api/me/data')).body.learning, []);
});

test('replace everything at once; a bad payload changes nothing', async () => {
  const { agent } = await newUser();
  const all = {
    facts: PARSED_FACTS, versions: [version],
    applications: [{ id: 'a1', company: 'Lumen Labs', role: 'Intern', date: '2026-12-01', versionName: 'Lumen Labs', status: 'applied' }],
    learning: [], session,
  };
  const res = await agent.put('/api/me/data').send(all);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, all);
  const dup = await agent.put('/api/me/data').send({ ...all, facts: [PARSED_FACTS[0], PARSED_FACTS[0]] });
  assert.equal(dup.status, 400);
  const invalid = await agent.put('/api/me/data').send({ ...all, versions: [{ ...version, kind: 'other' }] });
  assert.equal(invalid.status, 400);
  assert.deepEqual((await agent.get('/api/me/data')).body, all, 'unchanged after failed replaces');
});

test('one user never sees another user’s data', async () => {
  const a = await newUser();
  const b = await newUser();
  await a.agent.put('/api/me/facts/P1').send(PARSED_FACTS.find((f) => f.id === 'P1'));
  assert.deepEqual((await b.agent.get('/api/me/data')).body.facts, []);
  await b.agent.delete('/api/me/facts/P1');
  assert.equal((await a.agent.get('/api/me/data')).body.facts.length, 1, "b's delete does not touch a's item");
});

test('export downloads everything as a JSON file', async () => {
  const { agent } = await newUser();
  await agent.put('/api/me/facts/P1').send(PARSED_FACTS.find((f) => f.id === 'P1'));
  const res = await agent.get('/api/me/export');
  assert.match(res.headers['content-disposition'], /attachment; filename="resumelens-export-\d{4}-\d{2}-\d{2}\.json"/);
  assert.equal(res.body.facts[0].id, 'P1');
  assert.ok(res.body.exportedAt);
});

test('delete account: needs the password; removes the user, sessions and items', async () => {
  const { agent, email, password, id } = await newUser();
  await agent.put('/api/me/facts/P1').send(PARSED_FACTS.find((f) => f.id === 'P1'));
  assert.equal((await agent.delete('/api/me').send({ password: 'wrong password' })).status, 401);
  assert.equal((await agent.delete('/api/me').send({ password })).status, 204);
  for (const table of ['users', 'sessions', 'items']) {
    const col = table === 'users' ? 'id' : 'user_id';
    assert.equal((await db.query(`SELECT 1 FROM ${table} WHERE ${col} = $1`, [id])).length, 0, table);
  }
  assert.equal((await request(app).post('/api/auth/login').send({ email, password })).status, 401);
});

test('sign-in attempts are rate limited', async () => {
  const limited = createApp({ db, rateLimitPerMin: 20 });
  let last = 0;
  for (let i = 0; i < 21; i++) last = (await request(limited).post('/api/auth/login').send({ email: 'x@example.edu', password: 'nope nope' })).status;
  assert.equal(last, 429);
});

test('without a database, account routes answer 503 storage_unavailable', async () => {
  const res = await request(createApp({ rateLimitPerMin: 0 })).get('/api/auth/me');
  assert.equal(res.status, 503);
  assert.equal(res.body.error.code, 'storage_unavailable');
});
