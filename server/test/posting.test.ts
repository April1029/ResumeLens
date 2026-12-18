import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app';
import { HttpError } from '../src/errors';
import { decodeEntities, findJobPostingJsonLd, htmlToText } from '../src/posting/html';
import { blockedSite, fetchPosting, type Getter } from '../src/posting/fetchPosting';
import { FetchError, isPublicAddress, safeGet } from '../src/posting/safeGet';

console.log = () => {};
console.error = () => {};

const LONG = 'We build tools for campus clubs and need engineers who care about reliable software. '.repeat(4);

/** Fake network: maps exact URLs to bodies; anything else is a 404. */
const fakeGet = (routes: Record<string, string | { body: string; contentType?: string }>): Getter & { calls: string[] } => {
  const calls: string[] = [];
  const get = async (url: string) => {
    calls.push(url);
    const r = routes[url];
    if (r === undefined) throw new FetchError('http_status', 'HTTP 404', 404);
    const { body, contentType = 'text/html; charset=utf-8' } = typeof r === 'string' ? { body: r } : r;
    return { url, status: 200, contentType, body };
  };
  return Object.assign(get, { calls });
};

const rejectsWith = async (p: Promise<unknown>, status: number, code: string) => {
  await assert.rejects(p, (e: unknown) => e instanceof HttpError && e.status === status && e.code === code);
};

// ---------- html ----------
test('htmlToText keeps paragraphs and lists, drops scripts and markup', () => {
  const html = '<h2>About</h2>\n<p>We&rsquo;re hiring &amp; growing.</p><script>alert(1)</script><ul>\n<li>Python</li>\n<li><b>SQL</b></li></ul><p>Thanks</p>';
  assert.equal(htmlToText(html), 'About\n\nWe’re hiring & growing.\n\n- Python\n- SQL\n\nThanks');
});

test('htmlToText page mode drops nav and footer', () => {
  assert.equal(htmlToText('<nav>Home Jobs</nav><main><p>Role text</p></main><footer>© Acme</footer>', { page: true }), 'Role text');
});

test('decodeEntities handles numeric and named entities, leaves unknown ones', () => {
  assert.equal(decodeEntities('&#39;a&#x27; &nbsp;&foo;'), "'a'  &foo;");
});

test('findJobPostingJsonLd finds a JobPosting inside @graph', () => {
  const html = `<script type="application/ld+json">{"@graph":[{"@type":"Organization"},{"@type":"JobPosting","title":"SWE Intern","hiringOrganization":{"name":"Lumen Labs"},"description":"<p>Build APIs</p>"}]}</script>`;
  assert.deepEqual(findJobPostingJsonLd(html), { title: 'SWE Intern', company: 'Lumen Labs', description: '<p>Build APIs</p>' });
  assert.equal(findJobPostingJsonLd('<script type="application/ld+json">{bad json</script>'), null);
});

// ---------- blocked sites and addresses ----------
test('blockedSite matches known sites and their subdomains only', () => {
  assert.equal(blockedSite('www.linkedin.com'), 'LinkedIn');
  assert.equal(blockedSite('uk.indeed.com'), 'Indeed');
  assert.equal(blockedSite('app.joinhandshake.com'), 'Handshake');
  assert.equal(blockedSite('notlinkedin.com'), undefined);
  assert.equal(blockedSite('boards.greenhouse.io'), undefined);
});

test('isPublicAddress rejects private, loopback, link-local and mapped addresses', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', 'not-an-ip']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['8.8.8.8', '151.101.1.69', '2606:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
});

test('safeGet refuses internal targets before connecting', async () => {
  for (const url of ['http://127.0.0.1/', 'http://[::1]/', 'http://2130706433/', 'http://localhost/', 'http://printer.local/', 'file:///etc/passwd', 'http://a:b@example.com/', 'http://example.com:8080/']) {
    await assert.rejects(safeGet(url), (e: unknown) => e instanceof FetchError && (e.reason === 'blocked_address' || e.reason === 'bad_url'), url);
  }
});

// ---------- fetchPosting ----------
test('Greenhouse link uses the boards API and decodes escaped HTML', async () => {
  const get = fakeGet({
    'https://boards-api.greenhouse.io/v1/boards/lumen/jobs/123': JSON.stringify({ title: 'SWE Intern', company_name: 'Lumen Labs', content: '&lt;p&gt;Build REST APIs&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Python&lt;/li&gt;&lt;/ul&gt;' }),
  });
  const p = await fetchPosting('https://job-boards.greenhouse.io/lumen/jobs/123?utm=x', get);
  assert.equal(p.source, 'greenhouse');
  assert.equal(p.company, 'Lumen Labs');
  assert.equal(p.role, 'SWE Intern');
  assert.equal(p.text, 'SWE Intern\n\nBuild REST APIs\n\n- Python');
  assert.equal(p.truncated, false);
});

test('Lever link joins description, lists and additional text', async () => {
  const get = fakeGet({
    'https://api.lever.co/v0/postings/lumen-labs/abc': JSON.stringify({ text: 'Backend Intern', descriptionPlain: 'Intro.', lists: [{ text: 'You have', content: '<li>SQL</li><li>Git</li>' }], additionalPlain: 'Benefits.' }),
  });
  const p = await fetchPosting('https://jobs.lever.co/lumen-labs/abc/apply', get);
  assert.equal(p.company, 'Lumen Labs');
  assert.equal(p.text, 'Backend Intern\n\nIntro.\n\nYou have\n- SQL\n- Git\n\nBenefits.');
});

test('Ashby link finds the job on the board; a missing job reads as closed', async () => {
  const get = fakeGet({ 'https://api.ashbyhq.com/posting-api/job-board/lumen': JSON.stringify({ jobs: [{ id: 'j1', title: ' Data Intern ', descriptionPlain: 'Do data.' }] }) });
  const p = await fetchPosting('https://jobs.ashbyhq.com/lumen/j1', get);
  assert.deepEqual([p.source, p.role, p.text], ['ashby', 'Data Intern', 'Data Intern\n\nDo data.']);
  await rejectsWith(fetchPosting('https://jobs.ashbyhq.com/lumen/gone', get), 422, 'posting_unreadable');
});

test('Workday link (with or without locale) uses the CXS JSON endpoint; company from the tenant', async () => {
  const api = 'https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/External/job/Boston/SWE-Intern_R123';
  const get = fakeGet({ [api]: JSON.stringify({ jobPostingInfo: { title: 'SWE Intern', jobDescription: '<p>Build APIs</p><ul><li>Python</li></ul>' }, hiringOrganization: { name: 'ACME-Legal Entity LLC' } }) });
  for (const url of ['https://acme.wd5.myworkdayjobs.com/en-US/External/job/Boston/SWE-Intern_R123', 'https://acme.wd5.myworkdayjobs.com/External/job/Boston/SWE-Intern_R123']) {
    const p = await fetchPosting(url, get);
    assert.deepEqual([p.source, p.company, p.role, p.text], ['workday', 'Acme', 'SWE Intern', 'SWE Intern\n\nBuild APIs\n\n- Python']);
  }
  const site = fakeGet({ 'https://wd3.myworkdaysite.com/wday/cxs/acme/Careers/job/Remote/Data_R9': JSON.stringify({ jobPostingInfo: { title: 'Data', jobDescription: '<p>Do data</p>' } }) });
  assert.equal((await fetchPosting('https://wd3.myworkdaysite.com/recruiting/acme/Careers/job/Remote/Data_R9', site)).role, 'Data');
});

test('board APIs: one retry after a 429 (Workday rejects the first request)', async () => {
  let calls = 0;
  const get: Getter = async (url) => {
    if (++calls === 1) throw new FetchError('http_status', 'HTTP 429', 429);
    return { url, status: 200, contentType: 'application/json', body: JSON.stringify({ jobPostingInfo: { title: 'T', jobDescription: '<p>D</p>' } }) };
  };
  assert.equal((await fetchPosting('https://acme.wd1.myworkdayjobs.com/Ext/job/X/T_R1', get)).role, 'T');
  assert.equal(calls, 2);
  const always429: Getter = async () => { throw new FetchError('http_status', 'HTTP 429', 429); };
  await rejectsWith(fetchPosting('https://acme.wd1.myworkdayjobs.com/Ext/job/X/T_R1', always429), 422, 'posting_unreadable');
});

test('SmartRecruiters link joins the job ad sections', async () => {
  const get = fakeGet({
    'https://api.smartrecruiters.com/v1/companies/Acme/postings/7440001': JSON.stringify({
      name: 'Backend Intern', company: { name: 'Acme Corp' },
      jobAd: { sections: { companyDescription: { title: 'Company Description', text: '<p>We make tools.</p>' }, qualifications: { title: 'Qualifications', text: '<ul><li>SQL</li></ul>' }, empty: { title: 'Other' } } },
    }),
  });
  const p = await fetchPosting('https://jobs.smartrecruiters.com/Acme/7440001-backend-intern', get);
  assert.deepEqual([p.source, p.company, p.role], ['smartrecruiters', 'Acme Corp', 'Backend Intern']);
  assert.equal(p.text, 'Backend Intern\n\nCompany Description\nWe make tools.\n\nQualifications\n- SQL');
});

test('other sites: JSON-LD JobPosting first, then page text', async () => {
  const ld = `<html><script type="application/ld+json">{"@type":"JobPosting","title":"SWE","hiringOrganization":"Acme","description":"&lt;p&gt;${LONG}&lt;/p&gt;"}</script><body>menu</body></html>`;
  const p1 = await fetchPosting('https://careers.acme.com/1', fakeGet({ 'https://careers.acme.com/1': ld }));
  assert.deepEqual([p1.source, p1.company, p1.role], ['page', 'Acme', 'SWE']);
  assert.ok(p1.text.startsWith('SWE\n\nWe build tools'));

  const plain = `<html><head><title>SWE | Acme</title></head><body><nav>Home</nav><main><p>${LONG}</p></main></body></html>`;
  const p2 = await fetchPosting('https://careers.acme.com/2', fakeGet({ 'https://careers.acme.com/2': plain }));
  assert.equal(p2.role, 'SWE | Acme');
  assert.ok(!p2.text.includes('Home'));
});

test('a page with almost no text (built by JavaScript) is unreadable', async () => {
  await rejectsWith(fetchPosting('https://careers.acme.com/spa', fakeGet({ 'https://careers.acme.com/spa': '<div id="root"></div>' })), 422, 'posting_unreadable');
});

test('blocked sites are refused without any network call', async () => {
  const get = fakeGet({});
  await rejectsWith(fetchPosting('https://www.linkedin.com/jobs/view/42', get), 422, 'posting_blocked');
  assert.equal(get.calls.length, 0);
});

test('bad links are 400; network failures are 422, retryable when temporary', async () => {
  await rejectsWith(fetchPosting('not a url', fakeGet({})), 400, 'invalid_input');
  await rejectsWith(fetchPosting('ftp://example.com/x', fakeGet({})), 400, 'invalid_input');
  const timeout: Getter = async () => { throw new FetchError('timeout', 'slow'); };
  await assert.rejects(fetchPosting('https://careers.acme.com/x', timeout), (e: unknown) => e instanceof HttpError && e.code === 'posting_unreadable' && e.retryable);
  const blockedHop: Getter = async () => { throw new FetchError('blocked_address', 'That address is not on the public internet.'); };
  await rejectsWith(fetchPosting('https://redirects-inside.example/x', blockedHop), 400, 'invalid_input');
});

test('long postings are cut to 30,000 characters and marked', async () => {
  const get = fakeGet({ 'https://careers.acme.com/long': `<p>${'word '.repeat(10_000)}</p>` });
  const p = await fetchPosting('https://careers.acme.com/long', get);
  assert.equal(p.text.length, 30_000);
  assert.equal(p.truncated, true);
});

// ---------- route ----------
test('POST /api/fetch-posting validates url and returns the posting or a contract error', async () => {
  const app = createApp({
    rateLimitPerMin: 0,
    fetchPosting: async (url) => {
      if (url.includes('linkedin')) throw new HttpError(422, 'posting_blocked', 'LinkedIn blocks reading.');
      return { url, source: 'page', text: 'Posting', truncated: false };
    },
  });
  assert.equal((await request(app).post('/api/fetch-posting').send({})).status, 400);
  const ok = await request(app).post('/api/fetch-posting').send({ url: 'https://acme.com/job' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.text, 'Posting');
  const blocked = await request(app).post('/api/fetch-posting').send({ url: 'https://linkedin.com/jobs/1' });
  assert.equal(blocked.status, 422);
  assert.deepEqual(blocked.body, { error: { code: 'posting_blocked', message: 'LinkedIn blocks reading.', retryable: false } });
});
