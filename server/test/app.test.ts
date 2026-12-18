import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { InputError, ModelError } from '../../ai/src/index';
import { MASTER_DOC, PARSED_FACTS, REQUIREMENTS, SUGGESTIONS } from '../../shared/fixtures/demo';
import { createApp, type Ai } from '../src/app';

console.log = () => {}; // keep request logs out of test output
console.error = () => {};

const unused = async () => { throw new Error('not expected in this test'); };
const fakeAi = (over: Partial<Ai> = {}): Ai => ({
  parseResume: unused, extractRequirements: unused, analyzePosting: unused, chat: unused, gapBullets: unused, checkClaimsAI: unused, detailQuestions: unused, extractFact: unused,
  ...over,
});
const app = (over: Partial<Ai> = {}, rateLimitPerMin = 0) => createApp({ ai: fakeAi(over), rateLimitPerMin });

test('health reports provider without exposing the key', async () => {
  const res = await request(app()).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(typeof res.body.keyConfigured, 'boolean');
  assert.ok(!JSON.stringify(res.body).includes(process.env.GEMINI_API_KEY || '\u0000'));
});

test('parse-resume passes text through and returns the result', async () => {
  let got: unknown;
  const res = await request(app({ parseResume: async (i) => { got = i; return { facts: PARSED_FACTS, doc: MASTER_DOC, warnings: [] }; } }))
    .post('/api/parse-resume').send({ resumeText: 'Jordan Lee' });
  assert.equal(res.status, 200);
  assert.deepEqual(got, { resumeText: 'Jordan Lee' });
  assert.equal(res.body.facts.length, PARSED_FACTS.length);
});

test('invalid body returns 400 invalid_input naming the field, not the value', async () => {
  const res = await request(app()).post('/api/parse-resume').send({ resumeText: 42 });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'invalid_input');
  assert.equal(res.body.error.retryable, false);
  assert.match(res.body.error.message, /resumeText/);
});

test('malformed JSON returns 400 in the contract shape', async () => {
  const res = await request(app()).post('/api/parse-resume').set('content-type', 'application/json').send('{"resumeText":');
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'invalid_input');
});

test('InputError from ai/ maps to 400', async () => {
  const res = await request(app({ parseResume: async () => { throw new InputError('Resume text is empty.'); } }))
    .post('/api/parse-resume').send({ resumeText: ' ' });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.message, 'Resume text is empty.');
});

for (const [code, status] of [['model_error', 502], ['model_output_invalid', 502], ['rate_limited', 429], ['timeout', 504]] as const) {
  test(`ModelError ${code} maps to ${status}`, async () => {
    const res = await request(app({ parseResume: async () => { throw new ModelError(code, 'user-safe message'); } }))
      .post('/api/parse-resume').send({ resumeText: 'x' });
    assert.equal(res.status, status);
    assert.deepEqual(res.body, { error: { code, message: 'user-safe message', retryable: true } });
  });
}

test('unexpected errors return 500 without leaking the message', async () => {
  const res = await request(app({ parseResume: async () => { throw new Error('secret internals'); } }))
    .post('/api/parse-resume').send({ resumeText: 'x' });
  assert.equal(res.status, 500);
  assert.equal(res.body.error.code, 'internal_error');
  assert.ok(!JSON.stringify(res.body).includes('secret'));
});

test('analyze-posting strips notes', async () => {
  const res = await request(app({
    analyzePosting: async () => ({ company: 'Lumen Labs', role: 'Intern', requirements: REQUIREMENTS, suggestions: SUGGESTIONS, gaps: [], trims: [], notes: ['dropped S-9'] }),
  })).post('/api/analyze-posting').send({ postingText: 'We want...', facts: PARSED_FACTS, doc: MASTER_DOC });
  assert.equal(res.status, 200);
  assert.equal(res.body.company, 'Lumen Labs');
  assert.equal(res.body.notes, undefined);
});

test('analyze-posting rejects a malformed doc', async () => {
  const res = await request(app()).post('/api/analyze-posting').send({ postingText: 'x', facts: PARSED_FACTS, doc: { name: 'J' } });
  assert.equal(res.status, 400);
  assert.match(res.body.error.message, /doc/);
});

test('chat fills defaults and strips notes', async () => {
  let got: Parameters<Ai['chat']>[0] | undefined;
  const { resolvedBy: _r, ...req } = REQUIREMENTS[0];
  const res = await request(app({
    chat: async (i) => { got = i; return { reply: 'Tell me more.', newFact: null, suggestion: null, requirementUpdate: null, notes: [] }; },
  })).post('/api/chat').send({ requirement: req, message: 'We used AWS.', facts: PARSED_FACTS, doc: MASTER_DOC });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { reply: 'Tell me more.', newFact: null, suggestion: null, requirementUpdate: null });
  assert.deepEqual(got?.history, []);
  assert.deepEqual(got?.existingSuggestionIds, []);
  assert.deepEqual(got?.requirement.resolvedBy, []);
});

test('check-claims: mode selects whether the model runs; response matches the contract', async () => {
  const seen: (boolean | undefined)[] = [];
  const a = app({ checkClaimsAI: async (_i, o) => { seen.push(o?.useModel); return { warnings: [], addsNewDetail: false, modelChecked: !!o?.useModel }; } });
  const fast = await request(a).post('/api/check-claims').send({ text: 'Led a team', sources: PARSED_FACTS.slice(0, 2), mode: 'fast' });
  const full = await request(a).post('/api/check-claims').send({ text: 'Led a team', sources: PARSED_FACTS.slice(0, 2) });
  assert.deepEqual(seen, [false, true]);
  assert.deepEqual(fast.body, { warnings: [], addsNewDetail: false });
  assert.equal(full.status, 200);
});

test('detail-questions requires at least one fact', async () => {
  const res = await request(app()).post('/api/detail-questions').send({ facts: [] });
  assert.equal(res.status, 400);
});

test('gap-bullets fills defaults, strips notes, and rejects a missing answer', async () => {
  let got: Parameters<Ai['gapBullets']>[0] | undefined;
  const { resolvedBy: _r, ...req } = REQUIREMENTS[0];
  const res = await request(app({
    gapBullets: async (i) => { got = i; return { needMore: 'What was your part?', fact: null, suggestions: [], requirementUpdate: null, notes: ['x'] }; },
  })).post('/api/gap-bullets').send({ requirement: req, answer: 'I used Spring.', facts: PARSED_FACTS, doc: MASTER_DOC });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { needMore: 'What was your part?', fact: null, suggestions: [], requirementUpdate: null });
  assert.deepEqual(got?.existingSuggestionIds, []);
  const empty = await request(app()).post('/api/gap-bullets').send({ requirement: req, answer: 42, facts: PARSED_FACTS, doc: MASTER_DOC });
  assert.equal(empty.status, 400);
  assert.match(empty.body.error.message, /answer/);
});

test('extract-fact passes input through', async () => {
  const res = await request(app({ extractFact: async (i) => ({ facts: [{ id: 'P1.a', category: 'project', title: 'REST API', details: [i.answer], parentId: 'P1', origin: 'user' }] }) }))
    .post('/api/extract-fact').send({ question: 'What did you build?', answer: 'The REST endpoints.', targetFactId: 'P1', facts: PARSED_FACTS });
  assert.equal(res.status, 200);
  assert.equal(res.body.facts[0].details[0], 'The REST endpoints.');
});

test('unknown /api route returns 404 in the contract shape', async () => {
  const res = await request(app()).post('/api/nope').send({});
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'not_found');
});

test('rate limit returns 429 rate_limited; fast claim checks are not counted', async () => {
  const a = app({
    parseResume: async () => ({ facts: [], doc: MASTER_DOC, warnings: [] }),
    checkClaimsAI: async () => ({ warnings: [], addsNewDetail: false, modelChecked: false }),
  }, 2);
  for (let i = 0; i < 5; i++) assert.equal((await request(a).post('/api/check-claims').send({ text: 't', sources: [], mode: 'fast' })).status, 200);
  assert.equal((await request(a).post('/api/parse-resume').send({ resumeText: 'x' })).status, 200);
  assert.equal((await request(a).post('/api/parse-resume').send({ resumeText: 'x' })).status, 200);
  const res = await request(a).post('/api/parse-resume').send({ resumeText: 'x' });
  assert.equal(res.status, 429);
  assert.equal(res.body.error.code, 'rate_limited');
});

test('extract-requirements passes the posting through', async () => {
  let got: unknown;
  const res = await request(app({ extractRequirements: async (i) => { got = i; return { company: 'Lumen Labs', role: 'Intern', requirements: [{ id: 'R1', text: 'Python', short: 'Python', type: 'required' }] }; } }))
    .post('/api/extract-requirements').send({ postingText: 'We want Python.' });
  assert.equal(res.status, 200);
  assert.deepEqual(got, { postingText: 'We want Python.' });
  assert.equal(res.body.requirements[0].id, 'R1');
});

test('analyze-posting accepts the confirmed requirement list and validates it', async () => {
  let got: Parameters<Ai['analyzePosting']>[0] | undefined;
  const a = app({ analyzePosting: async (i) => { got = i; return { company: '', role: '', requirements: [], suggestions: [], gaps: [], trims: [], notes: [] }; } });
  const requirements = [{ id: 'R1', text: 'Python', short: 'Python', type: 'required' }];
  assert.equal((await request(a).post('/api/analyze-posting').send({ postingText: 'x', facts: PARSED_FACTS, doc: MASTER_DOC, requirements })).status, 200);
  assert.deepEqual(got?.requirements, requirements);
  const bad = await request(a).post('/api/analyze-posting').send({ postingText: 'x', facts: PARSED_FACTS, doc: MASTER_DOC, requirements: [{ id: 'R1', text: 'Python', short: 'P', type: 'must' }] });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error.message, /requirements/);
});
