# ResumeLens server

Express + TypeScript. Serves the endpoints in [`docs/api-contract.md`](../docs/api-contract.md) by calling the functions in [`ai/`](../ai/README.md). The routes only check the request body, call `ai/`, and turn errors into the contract's error shape. All AI logic and the ground rules live in `ai/`.

## Run
```bash
cd ai && npm install            # the server imports ai/src directly
cd ../server && npm install
cp .env.example .env            # add GEMINI_API_KEY
npm run dev                     # http://localhost:8787, restarts on change
```
In another terminal, `cd client && npm run dev`. Vite forwards `/api` to the server, so the client calls relative URLs like `fetch('/api/parse-resume')`.

Without a key the server still starts. `GET /api/health` reports `keyConfigured: false`, `check-claims` with `"mode": "fast"` works (rules only), and the routes that need the model return `502 model_error`.

## Routes
| Route | Calls | Notes |
|---|---|---|
| `GET /api/health` | | `{ ok, provider, keyConfigured }` |
| `POST /api/parse-resume` | `parseResume` | |
| `POST /api/extract-requirements` | `extractRequirements` | |
| `POST /api/analyze-posting` | `analyzePosting` | `notes` removed. Optional `requirements` (the confirmed list). `Accept: text/event-stream` streams progress (`src/sse.ts`) |
| `POST /api/chat` | `chat` | `history`, `existingSuggestionIds`, `requirement.resolvedBy` default to `[]`; `notes` removed |
| `POST /api/check-claims` | `checkClaimsAI` | `mode`: `fast` (rules only) or `full` (default) |
| `POST /api/detail-questions` | `detailQuestions` | `facts` must not be empty |
| `POST /api/extract-fact` | `extractFact` | |
| `POST /api/fetch-posting` | `src/posting/` | Job link to text. No model call |
| `POST /api/extract-text` | `src/upload/` | PDF, DOCX or text upload to text. No model call |

`fetch-posting` reads Greenhouse, Lever, Ashby, Workday and SmartRecruiters through their public JSON endpoints, and other sites through their schema.org `JobPosting` data or, failing that, the page text. It doesn't contact known blocking sites (LinkedIn, Indeed, Handshake, Glassdoor, …) at all; it answers `422 posting_blocked`, so the client can show the paste box straight away. Every request, redirects included, must resolve to a public IP address. This is checked in the socket's own DNS lookup, and custom ports, credentials in the URL and non-http schemes are refused, so the endpoint can't be used to reach internal services.

`extract-text` keeps the file in memory only (5 MB, 20 PDF pages at most) and detects the type from the file's bytes, not its name.

Request schemas are in `ai/src/requests.ts`, next to the response schemas, so there's one copy of zod.

## Accounts and storage
`/api/auth/*` and `/api/me/*` (contract section 8). With `DATABASE_URL` set, data goes to PostgreSQL. Without it, the server uses an embedded Postgres (PGlite) in `DATA_DIR` (default `server/.data`, git-ignored), so development needs no database install. Migrations in `src/db/migrations.ts` run at startup, and existing ones are never edited. Tests use an in-memory PGlite. To run the account tests against a real PostgreSQL, point `TEST_DATABASE_URL` at a throwaway database.

## Calling it from the client
`client/src/lib/api.ts` has one typed function per route (`parseResume`, `analyzePosting`, `chat`, `checkClaims`, `detailQuestions`, `extractFact`, `fetchPosting`, `extractText`). Each takes an optional `signal` and `timeoutMs`. A failed call throws `ApiError` with `code`, `status` and `retryable`, and `userMessage(err)` gives the plain-language text to show. `test/contract-types.test.ts` makes `npm run typecheck` fail if those response types drift from what `ai/` and the routes return.

```ts
import { fetchPosting, userMessage, ApiError } from '../lib/api';
try {
  const posting = await fetchPosting({ url });
} catch (e) {
  if (e instanceof ApiError && (e.code === 'posting_blocked' || e.code === 'posting_unreadable')) showPasteBox(userMessage(e));
  else showError(userMessage(e));
}
```

## Errors
`{ "error": { "code", "message", "retryable" } }`. Body fails validation or isn't valid JSON: `400 invalid_input`. Body over 200 KB: `413 invalid_input`. `ModelError`: `502` / `429` / `504` as in the contract. Unknown `/api` path: `404 not_found`. Posting link from a blocking site: `422 posting_blocked`; site couldn't be read: `422 posting_unreadable`. Upload of another type: `415 unsupported_file`; broken, password-protected or scanned file: `422 file_unreadable`; file over 5 MB: `413 invalid_input`. Anything else: `500 internal_error`, with a generic message.

## Limits and logging
- `RATE_LIMIT_PER_MIN` (default 20) requests per minute per IP that may call the model; `check-claims` in `fast` mode isn't counted. `0` turns it off.
- Each model attempt times out after 30 s (fast tier) or 90 s (smart tier); `LLM_TIMEOUT_MS` overrides both.
- Logs carry a request id, route, status, duration and error code. Request bodies and resume text are never logged (ground rule 6).

## Tests
```bash
npm run typecheck && npm test   # fake ai/ and fake network; no model or internet calls
```
