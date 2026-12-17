// POST /api/fetch-posting: turn a job link into posting text. Known boards (Greenhouse, Lever, Ashby) go
// through their public JSON APIs; other sites are read as HTML (schema.org JobPosting first, then page text).
// Sites that block reading are not fetched at all, so the client can show the paste box at once.
import { HttpError } from '../errors';
import { findJobPostingJsonLd, htmlToText, pageTitle, tidy } from './html';
import { FetchError, safeGet, type GetOptions, type GetResult } from './safeGet';

export interface Posting {
  url: string;
  source: 'greenhouse' | 'lever' | 'ashby' | 'page';
  company?: string;
  role?: string;
  text: string;
  /** True when the text was cut to MAX_TEXT, the limit analyze-posting accepts. */
  truncated: boolean;
}

export type Getter = (url: string, opts?: GetOptions) => Promise<GetResult>;

const MAX_TEXT = 30_000;
const MIN_TEXT = 200;

/** Sites that refuse automated reading or need a login. Matched on the host and its subdomains. */
export const BLOCKED_SITES: Record<string, string> = {
  'linkedin.com': 'LinkedIn', 'indeed.com': 'Indeed', 'joinhandshake.com': 'Handshake', 'glassdoor.com': 'Glassdoor',
  'wellfound.com': 'Wellfound', 'ziprecruiter.com': 'ZipRecruiter',
};

export const blockedSite = (host: string) => {
  const h = host.toLowerCase().replace(/\.$/, '');
  return Object.entries(BLOCKED_SITES).find(([d]) => h === d || h.endsWith(`.${d}`) || new RegExp(`(^|\\.)${d.split('.')[0]}\\.[a-z.]+$`).test(h))?.[1];
};

const titleCase = (slug: string) => slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const unreadable = (message: string, retryable = false) => new HttpError(422, 'posting_unreadable', message, retryable);

export async function fetchPosting(rawUrl: string, get: Getter = safeGet): Promise<Posting> {
  let u: URL;
  try { u = new URL(rawUrl.trim()); } catch { throw new HttpError(400, 'invalid_input', 'That is not a valid link.'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new HttpError(400, 'invalid_input', 'Only http and https links are supported.');
  const site = blockedSite(u.hostname);
  if (site) throw new HttpError(422, 'posting_blocked', `${site} doesn't let us read postings directly. Paste the text instead.`);

  let out: Omit<Posting, 'url' | 'truncated'>;
  try {
    out = (await fromBoardApi(u, get)) ?? (await fromPage(u, get));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (e instanceof FetchError) {
      if (e.reason === 'bad_url' || e.reason === 'blocked_address') throw new HttpError(400, 'invalid_input', e.message);
      if (e.status === 404 || e.status === 410) throw unreadable('That posting could not be found. It may have closed.');
      throw unreadable(`We couldn't read ${u.hostname}. Some sites block automatic reading.`, e.reason === 'timeout' || (e.status ?? 0) >= 500);
    }
    throw e;
  }
  const text = out.text.length > MAX_TEXT ? out.text.slice(0, MAX_TEXT) : out.text;
  return { url: u.toString(), ...out, text, truncated: out.text.length > MAX_TEXT };
}

async function getJson(get: Getter, url: string): Promise<unknown> {
  // Fixed, trusted API hosts; a whole Ashby board can be several MB.
  const r = await get(url, { maxBytes: 15_000_000, timeoutMs: 12_000, accept: 'application/json' });
  try { return JSON.parse(r.body); } catch { throw new FetchError('network', 'The job board returned something unexpected.'); }
}

async function fromBoardApi(u: URL, get: Getter): Promise<Omit<Posting, 'url' | 'truncated'> | null> {
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);

  // boards.greenhouse.io/{board}/jobs/{id} and job-boards.greenhouse.io/{board}/jobs/{id}
  if (/^(boards|job-boards)\.greenhouse\.io$/.test(host) && parts[1] === 'jobs' && /^\d+$/.test(parts[2] ?? '')) {
    const j = await getJson(get, `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(parts[0])}/jobs/${parts[2]}`) as { title?: string; company_name?: string; content?: string };
    // `content` is HTML with its entities escaped once more: decode to HTML, then to text.
    const text = htmlToText(decodeTwice(j.content ?? ''));
    return { source: 'greenhouse', company: j.company_name || titleCase(parts[0]), role: j.title, text: withTitle(j.title, text) };
  }

  // jobs.lever.co/{company}/{id}
  if (host === 'jobs.lever.co' && parts.length >= 2) {
    const j = await getJson(get, `https://api.lever.co/v0/postings/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`) as {
      text?: string; descriptionPlain?: string; additionalPlain?: string; lists?: { text?: string; content?: string }[];
    };
    const lists = (j.lists ?? []).map((l) => `${tidy(l.text ?? '')}\n${htmlToText(l.content ?? '')}`).join('\n\n');
    const text = tidy([j.descriptionPlain, lists, j.additionalPlain].filter(Boolean).join('\n\n'));
    return { source: 'lever', company: titleCase(parts[0]), role: j.text, text: withTitle(j.text, text) };
  }

  // jobs.ashbyhq.com/{org}/{id}: the public API lists the whole board, so find the job in it.
  if (host === 'jobs.ashbyhq.com' && parts.length >= 2) {
    const board = await getJson(get, `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(parts[0])}`) as { jobs?: { id: string; title?: string; descriptionPlain?: string; descriptionHtml?: string }[] };
    const j = board.jobs?.find((x) => x.id === parts[1]);
    if (!j) throw new FetchError('http_status', 'Job not on board.', 404);
    const text = j.descriptionPlain ? tidy(j.descriptionPlain) : htmlToText(j.descriptionHtml ?? '');
    return { source: 'ashby', company: titleCase(parts[0]), role: j.title?.trim(), text: withTitle(j.title?.trim(), text) };
  }
  return null;
}

async function fromPage(u: URL, get: Getter): Promise<Omit<Posting, 'url' | 'truncated'>> {
  const r = await get(u.toString());
  if (!/html|xml|text\/plain/i.test(r.contentType) && r.contentType) throw unreadable('That link is not a web page. Paste the posting text instead.');
  const ld = findJobPostingJsonLd(r.body);
  if (ld?.description) {
    const text = htmlToText(decodeTwice(ld.description));
    if (text.length >= MIN_TEXT) return { source: 'page', company: ld.company, role: ld.title, text: withTitle(ld.title, text) };
  }
  const text = htmlToText(r.body, { page: true });
  // Pages built in the browser (JavaScript) arrive nearly empty.
  if (text.length < MIN_TEXT) throw unreadable(`We couldn't read ${u.hostname}. Some sites block automatic reading.`);
  return { source: 'page', company: ld?.company, role: ld?.title ?? pageTitle(r.body), text };
}

/** Some feeds escape their HTML twice (`&lt;p&gt;`); turn that back into markup before converting. */
function decodeTwice(s: string): string {
  return /&lt;\/?[a-z]/i.test(s) ? s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&') : s;
}

const withTitle = (title: string | undefined, text: string) => (title && !text.startsWith(title) ? `${title}\n\n${text}` : text);
