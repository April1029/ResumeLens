// The real client module (client/src/lib/api.ts) against a real listening server with a fake ai/.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { InputError, ModelError } from '../../ai/src/index';
import { MASTER_DOC, PARSED_FACTS } from '../../shared/fixtures/demo';
import * as api from '../../client/src/lib/api';
import { createApp, type Ai } from '../src/app';

console.log = () => {};
console.error = () => {};

let behavior: 'ok' | 'model_error' | 'input_error' | 'slow' = 'ok';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const unused = async () => { throw new Error('unused'); };
const fake: Ai = {
  parseResume: unused, extractRequirements: unused, chat: unused, gapBullets: unused, checkClaimsAI: unused, detailQuestions: unused, extractFact: unused,
  analyzePosting: async (_i, opts) => {
    opts?.onProgress?.('reading');
    if (behavior === 'input_error') throw new InputError('The fact bank is empty.');
    opts?.onProgress?.('comparing');
    if (behavior === 'slow') await sleep(300);
    if (behavior === 'model_error') throw new ModelError('model_output_invalid', 'The AI returned an answer we could not use.');
    opts?.onProgress?.('checking');
    return { company: 'Lumen Labs', role: 'Intern', requirements: [], suggestions: [], gaps: [], trims: [], notes: ['secret'] };
  },
};

let server: Server;
const realFetch = globalThis.fetch;
before(async () => {
  server = createApp({ ai: fake, rateLimitPerMin: 0 }).listen(0);
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as AddressInfo;
  globalThis.fetch = ((u: string, init?: RequestInit) => realFetch(`http://127.0.0.1:${port}${u}`, init)) as typeof fetch;
});
after(() => { globalThis.fetch = realFetch; server.close(); });

const input = { postingText: 'We want Python.', facts: PARSED_FACTS, doc: MASTER_DOC };

test('streamed analysis: stages in order, then the result without notes', async () => {
  behavior = 'ok';
  const stages: string[] = [];
  const out = await api.analyzePosting(input, { onProgress: (s) => stages.push(s) });
  assert.deepEqual(stages, ['reading', 'comparing', 'checking']);
  assert.equal(out.company, 'Lumen Labs');
  assert.equal((out as unknown as { notes?: unknown }).notes, undefined);
});

test('plain JSON analysis still works', async () => {
  behavior = 'ok';
  assert.equal((await api.analyzePosting(input)).role, 'Intern');
});

test('a model error mid-stream arrives as ApiError with the contract code and status', async () => {
  behavior = 'model_error';
  const stages: string[] = [];
  await assert.rejects(api.analyzePosting(input, { onProgress: (s) => stages.push(s) }), (e: unknown) =>
    e instanceof api.ApiError && e.code === 'model_output_invalid' && e.status === 502 && e.retryable);
  assert.deepEqual(stages, ['reading', 'comparing']);
});

test('input errors thrown inside the run arrive as 400 invalid_input over the stream', async () => {
  behavior = 'input_error';
  await assert.rejects(api.analyzePosting(input, { onProgress: () => {} }), (e: unknown) => e instanceof api.ApiError && e.code === 'invalid_input' && e.status === 400);
});

test('a malformed body is rejected before streaming, as a normal JSON error', async () => {
  await assert.rejects(api.analyzePosting({ ...input, doc: {} as never }, { onProgress: () => {} }), (e: unknown) => e instanceof api.ApiError && e.code === 'invalid_input' && e.status === 400);
});

test('cancel and timeout during a stream', async () => {
  behavior = 'slow';
  const ctrl = new AbortController();
  const p = api.analyzePosting(input, { onProgress: (s) => { if (s === 'comparing') ctrl.abort(); }, signal: ctrl.signal });
  await assert.rejects(p, (e: unknown) => e instanceof api.ApiError && e.code === 'aborted');
  await assert.rejects(api.analyzePosting(input, { onProgress: () => {}, timeoutMs: 50 }), (e: unknown) => e instanceof api.ApiError && e.code === 'timeout');
});
