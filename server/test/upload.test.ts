import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { createApp } from '../src/app';
import { detectKind } from '../src/upload/extractText';

console.log = () => {};
console.error = () => {};

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const EXPECTED = 'Jordan Lee\njordan.lee@example.edu\nEDUCATION\nB.S. Computer Science, State University\nPROJECTS\nClubHub: Flask, PostgreSQL, Docker\n- Built REST endpoints for events and RSVPs\n- Wrote unit tests';
const app = () => createApp({ rateLimitPerMin: 0 });
const upload = (buf: Buffer, filename: string) => request(app()).post('/api/extract-text').attach('file', buf, filename);

test('detectKind uses file contents, not the name', () => {
  assert.equal(detectKind(fixture('resume.pdf'), 'resume.txt'), 'pdf');
  assert.equal(detectKind(fixture('resume.docx'), 'resume.docx'), 'docx');
  assert.equal(detectKind(Buffer.from('plain résumé text'), 'a.pdf'), 'txt');
  assert.equal(detectKind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]), 'photo.png'), null);
});

for (const [file, kind] of [['resume.pdf', 'pdf'], ['resume.docx', 'docx']] as const) {
  test(`${kind} upload returns one line per resume line`, async () => {
    const res = await upload(fixture(file), file);
    assert.equal(res.status, 200);
    assert.equal(res.body.kind, kind);
    assert.equal(res.body.text, EXPECTED);
    assert.equal(res.body.truncated, false);
    if (kind === 'pdf') assert.equal(res.body.pages, 1);
  });
}

test('plain text upload works', async () => {
  const res = await upload(Buffer.from(EXPECTED), 'resume.txt');
  assert.equal(res.status, 200);
  assert.equal(res.body.text, EXPECTED);
});

test('a PDF without a text layer (scan) is 422 file_unreadable', async () => {
  const res = await upload(fixture('scanned.pdf'), 'scan.pdf');
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'file_unreadable');
  assert.match(res.body.error.message, /scanned/);
});

test('a broken PDF or DOCX is 422 file_unreadable', async () => {
  assert.equal((await upload(Buffer.from('%PDF-1.4 garbage'), 'x.pdf')).body.error.code, 'file_unreadable');
  assert.equal((await upload(Buffer.from([0x50, 0x4b, 3, 4, 1, 2, 3]), 'x.docx')).body.error.code, 'file_unreadable');
});

test('other file types are 415 unsupported_file', async () => {
  const res = await upload(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]), 'photo.png');
  assert.equal(res.status, 415);
  assert.equal(res.body.error.code, 'unsupported_file');
});

test('missing file is 400; wrong field name is 400; over 5 MB is 413', async () => {
  assert.equal((await request(app()).post('/api/extract-text').field('x', 'y')).status, 400);
  const wrong = await request(app()).post('/api/extract-text').attach('resume', Buffer.from(EXPECTED), 'a.txt');
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.error.code, 'invalid_input');
  const big = await upload(Buffer.alloc(5 * 1024 * 1024 + 1, 0x61), 'big.txt');
  assert.equal(big.status, 413);
  assert.equal(big.body.error.code, 'invalid_input');
});

test('long text is cut to 30,000 characters and marked', async () => {
  const res = await upload(Buffer.from('word '.repeat(10_000)), 'long.txt');
  assert.equal(res.body.text.length, 30_000);
  assert.equal(res.body.truncated, true);
});

test('a DOCX that would unpack past 50 MB is refused before unzipping', async () => {
  const res = await upload(fixture('bomb.docx'), 'bomb.docx');
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'file_unreadable');
  assert.match(res.body.error.message, /too large/);
});

test('zipProblem accepts a normal DOCX', async () => {
  const { zipProblem } = await import('../src/upload/extractText');
  assert.equal(zipProblem(fixture('resume.docx')), null);
});
