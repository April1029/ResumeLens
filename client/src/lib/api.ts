// Typed calls to the ResumeLens server (docs/api-contract.md).
// In development Vite forwards /api to server/ (see vite.config.ts).
import type { Application, EvidenceState, Fact, Gap, LearningItem, PostingRequirement, Requirement, ResumeDoc, Session, Suggestion, Trim, Version } from '../types';

// ---------- response types (the contract) ----------
export interface ParseResumeResponse { facts: Fact[]; doc: ResumeDoc; warnings: string[] }

export interface ExtractRequirementsResponse { company: string; role: string; requirements: PostingRequirement[] }

export interface AnalyzePostingResponse {
  company: string;
  role: string;
  requirements: Requirement[];
  suggestions: Suggestion[];
  gaps: Gap[];
  trims: Trim[];
}

export interface ChatTurn { role: 'assistant' | 'user'; text: string }
export interface ChatResponse {
  reply: string;
  newFact: Fact | null;
  suggestion: Suggestion | null;
  requirementUpdate: { reqId: string; base: EvidenceState; evidence: string[] } | null;
}

/** Explore gaps: one answer becomes a saved fact and 1-3 bullet points, or a question when it has no concrete detail yet. */
export interface GapBulletsResponse {
  needMore: string;
  fact: Fact | null;
  suggestions: Suggestion[];
  requirementUpdate: { reqId: string; base: EvidenceState; evidence: string[] } | null;
}

export interface ClaimWarning { kind: 'stronger' | 'unsupported' | 'new-detail'; span: string; message: string }
export interface CheckClaimsResponse { warnings: ClaimWarning[]; addsNewDetail: boolean }

export interface DetailQuestion { id: string; about: string; targetFactId: string; question: string }
export interface DetailQuestionsResponse { questions: DetailQuestion[] }

export interface ExtractFactResponse { facts: Fact[] }

export interface FetchPostingResponse {
  url: string;
  source: 'greenhouse' | 'lever' | 'ashby' | 'workday' | 'smartrecruiters' | 'page';
  company?: string;
  role?: string;
  text: string;
  truncated: boolean;
}

export interface User { id: string; email: string }

/** Everything a signed-in user has saved. */
export interface UserData {
  facts: Fact[];
  versions: Version[];
  applications: Application[];
  learning: LearningItem[];
  session: Session | null;
}
/** What each kind of saved item holds. The session is one item with id "current". */
export interface SavedItems { facts: Fact; versions: Version; applications: Application; learning: LearningItem; session: Session }

export interface ExtractTextResponse { kind: 'pdf' | 'docx' | 'txt'; text: string; pages?: number; truncated: boolean }

// ---------- errors ----------
export type ApiErrorCode =
  | 'invalid_input' | 'model_error' | 'model_output_invalid' | 'rate_limited' | 'timeout' | 'not_found' | 'internal_error'
  | 'posting_blocked' | 'posting_unreadable' | 'unsupported_file' | 'file_unreadable'
  /** The deployment requires an access code (see setAccessCode). */
  | 'access_denied'
  /** Accounts: no valid session cookie / wrong email or password / email already registered / server has no database. */
  | 'not_signed_in' | 'invalid_credentials' | 'email_taken' | 'storage_unavailable'
  /** Client-side: the server could not be reached, or the call was cancelled. */
  | 'network' | 'aborted';

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly retryable: boolean;
  constructor(code: ApiErrorCode, message: string, status = 0, retryable = false) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

/**
 * Plain-language text for an error, for the UI. The server's own message is already user-safe for
 * input, posting and file errors, so it is used as is; the rest get a calm, generic line.
 * The UI keeps the user's input and never falls back to invented content (contract: error shape).
 */
export function userMessage(e: unknown): string {
  if (!(e instanceof ApiError)) return 'Something went wrong. Your work is still here; try again.';
  switch (e.code) {
    case 'invalid_credentials': case 'email_taken': case 'not_signed_in':
      return e.message;
    case 'storage_unavailable': return 'Saving isn’t available right now. Your work is still here in this tab.';
    case 'invalid_input':
      // "Invalid request: …" means the client sent a malformed body: our bug, not the user's, so don't show field names.
      return e.message.startsWith('Invalid request:') ? 'Something went wrong on our side. Your work is still here; try again.' : e.message;
    case 'posting_blocked': case 'posting_unreadable': case 'unsupported_file': case 'file_unreadable':
      return e.message;
    case 'access_denied': return 'Enter the access code you were given to use ResumeLens.';
    case 'rate_limited': return 'ResumeLens is busy right now. Wait a moment and try again.';
    case 'timeout': return 'That took longer than expected. Try again.';
    case 'network': return 'Could not reach ResumeLens. Check your connection and try again.';
    case 'aborted': return 'Cancelled.';
    default: return 'The analysis didn’t work this time. Your work is still here; try again.';
  }
}

// ---------- transport ----------
export interface CallOptions {
  /** Cancel the call (e.g. the user left the screen or typed again). */
  signal?: AbortSignal;
  /** Give up after this long. Defaults per endpoint below. */
  timeoutMs?: number;
}

const BASE = '/api';
const ACCESS_KEY = 'resumelens.accessCode';

/** Test deployments may require a shared access code. Stored in this browser only. */
export function setAccessCode(code: string | null) {
  try {
    if (code) localStorage.setItem(ACCESS_KEY, code);
    else localStorage.removeItem(ACCESS_KEY);
  } catch { /* storage unavailable: the code can't be remembered */ }
}
const accessHeader = (): Record<string, string> => {
  let code: string | null = null;
  try { code = localStorage.getItem(ACCESS_KEY); } catch { /* storage unavailable (private mode, tests): no code */ }
  return code ? { 'x-access-code': code } : {};
};

/** One signal that fires on the caller's signal or the timeout, whichever comes first. */
function withTimeout(signal: AbortSignal | undefined, ms: number): { signal: AbortSignal; timedOut: () => boolean; done: () => void } {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, ms);
  const onAbort = () => ctrl.abort();
  if (signal?.aborted) ctrl.abort();
  else signal?.addEventListener('abort', onAbort, { once: true });
  return { signal: ctrl.signal, timedOut: () => timedOut, done: () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); } };
}

async function request<T>(path: string, body: BodyInit, json: boolean, { signal, timeoutMs = 30_000 }: CallOptions): Promise<T> {
  const t = withTimeout(signal, timeoutMs);
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method: 'POST',
      body,
      headers: { ...accessHeader(), ...(json ? { 'content-type': 'application/json' } : {}) },
      signal: t.signal,
    });
  } catch {
    t.done();
    if (t.timedOut()) throw new ApiError('timeout', 'The request took too long.', 0, true);
    if (signal?.aborted) throw new ApiError('aborted', 'Cancelled.');
    throw new ApiError('network', 'Could not reach the server.', 0, true);
  }
  t.done();
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw toApiError(res.status, data);
  return data as T;
}

const post = <T>(path: string, payload: unknown, opts: CallOptions = {}) => request<T>(path, JSON.stringify(payload), true, opts);

/** GET / PUT / DELETE for accounts and saved data. Same-origin fetch sends the session cookie. */
async function call<T>(method: 'GET' | 'PUT' | 'DELETE' | 'POST', path: string, payload?: unknown, { signal, timeoutMs = 20_000 }: CallOptions = {}): Promise<T> {
  const t = withTimeout(signal, timeoutMs);
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      body: payload === undefined ? undefined : JSON.stringify(payload),
      headers: { ...accessHeader(), ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
      credentials: 'same-origin',
      signal: t.signal,
    });
  } catch {
    t.done();
    if (t.timedOut()) throw new ApiError('timeout', 'The request took too long.', 0, true);
    if (signal?.aborted) throw new ApiError('aborted', 'Cancelled.');
    throw new ApiError('network', 'Could not reach the server.', 0, true);
  }
  t.done();
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw toApiError(res.status, data);
  return data as T;
}

const toApiError = (status: number, data: unknown) => {
  const err = (data as { error?: { code?: ApiErrorCode; message?: string; retryable?: boolean } } | null)?.error;
  return new ApiError(err?.code ?? 'internal_error', err?.message ?? `Request failed (${status}).`, status, err?.retryable ?? status >= 500);
};

/**
 * POST and read server-sent events: `progress` events go to onProgress, then one `result` or `error`.
 * Errors found before the stream starts (bad input, rate limit) arrive as a normal JSON error response.
 */
async function postStream<T>(path: string, payload: unknown, onProgress: (stage: string) => void, { signal, timeoutMs = 30_000 }: CallOptions): Promise<T> {
  const t = withTimeout(signal, timeoutMs);
  const fail = () => {
    if (t.timedOut()) return new ApiError('timeout', 'The request took too long.', 0, true);
    if (signal?.aborted) return new ApiError('aborted', 'Cancelled.');
    return new ApiError('network', 'Could not reach the server.', 0, true);
  };
  try {
    let res: Response;
    try {
      res = await fetch(BASE + path, {
        method: 'POST',
        body: JSON.stringify(payload),
        headers: { ...accessHeader(), 'content-type': 'application/json', accept: 'text/event-stream' },
        signal: t.signal,
      });
    } catch {
      throw fail();
    }
    if (!res.ok || !res.headers.get('content-type')?.includes('text/event-stream') || !res.body) {
      throw toApiError(res.status, await res.json().catch(() => null));
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try { chunk = await reader.read(); } catch { throw fail(); }
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let cut: number;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (!event || data === undefined) continue; // ping comments
        const parsed: unknown = JSON.parse(data);
        if (event === 'progress') onProgress((parsed as { stage: string }).stage);
        else if (event === 'result') return parsed as T;
        else if (event === 'error') throw toApiError((parsed as { status: number }).status, parsed);
      }
    }
    throw new ApiError('network', 'The connection closed before the analysis finished.', 0, true);
  } finally {
    t.done();
  }
}

// ---------- endpoints ----------
/** 1. Resume text -> fact bank + structured master resume. */
export const parseResume = (input: { resumeText: string }, opts?: CallOptions) =>
  post<ParseResumeResponse>('/parse-resume', input, { timeoutMs: 120_000, ...opts });

/** 2a. Posting -> company, role and requirements, for the "Check what we found" step. Fast. */
export const extractRequirements = (input: { postingText: string; company?: string; role?: string }, opts?: CallOptions) =>
  post<ExtractRequirementsResponse>('/extract-requirements', input, { timeoutMs: 60_000, ...opts });

/**
 * 2. Posting -> evidence, suggestions, gaps and trims. Pass `requirements` as the user confirmed them
 * (after extractRequirements); the response keeps exactly that list. The slow one: show progress.
 */
export type AnalyzeStage = 'reading' | 'comparing' | 'checking';
export function analyzePosting(
  input: { postingText: string; company?: string; role?: string; facts: Fact[]; doc: ResumeDoc; requirements?: PostingRequirement[] },
  opts: CallOptions & { /** Pass to get stage updates while the analysis runs (streams the response). */ onProgress?: (stage: AnalyzeStage) => void } = {},
) {
  const { onProgress, ...rest } = opts;
  const o = { timeoutMs: 180_000, ...rest };
  return onProgress
    ? postStream<AnalyzePostingResponse>('/analyze-posting', input, (s) => onProgress(s as AnalyzeStage), o)
    : post<AnalyzePostingResponse>('/analyze-posting', input, o);
}

/** 3. One turn of the gap chat. May return a new fact and a suggestion that cites it. */
export const chat = (
  input: { requirement: Requirement; message: string; history?: ChatTurn[]; facts: Fact[]; doc: ResumeDoc; existingSuggestionIds?: string[] },
  opts?: CallOptions,
) => post<ChatResponse>('/chat', input, { timeoutMs: 90_000, ...opts });

/** 3b. Explore gaps: turn the user's answer into a fact plus 1-3 bullet points that cite it. */
export const gapBullets = (
  input: { requirement: Requirement; answer: string; facts: Fact[]; doc: ResumeDoc; existingSuggestionIds?: string[] },
  opts?: CallOptions,
) => post<GapBulletsResponse>('/gap-bullets', input, { timeoutMs: 90_000, ...opts });

/**
 * 4. Check edited suggestion text against its facts. `fast` = rules only, instant, fine on every typing pause;
 * `full` = rules + model, call when the user stops editing. An empty list means nothing found, not "verified".
 */
export const checkClaims = (input: { text: string; sources: Fact[]; original?: string; mode?: 'fast' | 'full' }, opts?: CallOptions) =>
  post<CheckClaimsResponse>('/check-claims', input, { timeoutMs: input.mode === 'fast' ? 5_000 : 30_000, ...opts });

/** 5. Follow-up questions that draw out specifics the resume leaves out. */
export const detailQuestions = (input: { facts: Fact[]; max?: number }, opts?: CallOptions) =>
  post<DetailQuestionsResponse>('/detail-questions', input, { timeoutMs: 60_000, ...opts });

/** 5b. The user's answer to one question -> facts (shown to the user to confirm before they count). */
export const extractFact = (input: { question: string; answer: string; targetFactId?: string; facts: Fact[] }, opts?: CallOptions) =>
  post<ExtractFactResponse>('/extract-fact', input, { timeoutMs: 60_000, ...opts });

/**
 * 6. Job link -> posting text. On `posting_blocked` or `posting_unreadable`, show the paste box
 * and keep the link for the Applications log.
 */
export const fetchPosting = (input: { url: string }, opts?: CallOptions) =>
  post<FetchPostingResponse>('/fetch-posting', input, { timeoutMs: 20_000, ...opts });

/** 7. Uploaded resume (PDF, DOCX or text, 5 MB max) -> plain text for parseResume. */
export function extractText(file: File | Blob, opts?: CallOptions & { filename?: string }) {
  const form = new FormData();
  form.append('file', file, opts?.filename ?? (file instanceof File ? file.name : 'resume'));
  return request<ExtractTextResponse>('/extract-text', form, false, { timeoutMs: 30_000, ...opts });
}

// ---------- accounts ----------
/** Create an account and sign in (sets the session cookie). Throws email_taken, or invalid_input with a message to show. */
export const signUp = (input: { email: string; password: string }, opts?: CallOptions) => call<{ user: User }>('POST', '/auth/signup', input, opts);
/** Throws invalid_credentials when the email and password don't match. */
export const signIn = (input: { email: string; password: string }, opts?: CallOptions) => call<{ user: User }>('POST', '/auth/login', input, opts);
export const signOut = (opts?: CallOptions) => call<void>('POST', '/auth/logout', undefined, opts);
/** The signed-in user, or null when not signed in. */
export async function currentUser(opts?: CallOptions): Promise<User | null> {
  try {
    return (await call<{ user: User }>('GET', '/auth/me', undefined, opts)).user;
  } catch (e) {
    if (e instanceof ApiError && (e.code === 'not_signed_in' || e.code === 'storage_unavailable')) return null;
    throw e;
  }
}
/** Deletes the account and everything saved in it. Asks for the password again. */
export const deleteAccount = (input: { password: string }, opts?: CallOptions) => call<void>('DELETE', '/me', input, opts);

// ---------- saved data (signed in) ----------
export const loadData = (opts?: CallOptions) => call<UserData>('GET', '/me/data', undefined, opts);
/** Replace everything at once: importing a backup, or the first save after signing up. All or nothing. */
export const replaceData = (data: UserData, opts?: CallOptions) => call<UserData>('PUT', '/me/data', data, opts);
/** Save one item (create or update). For the session, pass id "current". */
export const saveItem = <K extends keyof SavedItems>(kind: K, id: string, item: SavedItems[K], opts?: CallOptions) =>
  call<SavedItems[K]>('PUT', `/me/${kind}/${encodeURIComponent(id)}`, item, opts);
export const deleteItem = (kind: keyof SavedItems, id: string, opts?: CallOptions) =>
  call<void>('DELETE', `/me/${kind}/${encodeURIComponent(id)}`, undefined, opts);
/** URL for a download link: <a href={exportUrl} download>. */
export const exportUrl = `${BASE}/me/export`;
