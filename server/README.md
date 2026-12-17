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
| `POST /api/analyze-posting` | `analyzePosting` | `notes` removed from the response |
| `POST /api/chat` | `chat` | `history`, `existingSuggestionIds`, `requirement.resolvedBy` default to `[]`; `notes` removed |
| `POST /api/check-claims` | `checkClaimsAI` | `mode`: `fast` (rules only) or `full` (default) |
| `POST /api/detail-questions` | `detailQuestions` | `facts` must not be empty |
| `POST /api/extract-fact` | `extractFact` | |

Request schemas are in `ai/src/requests.ts`, next to the response schemas, so there's one copy of zod.

## Errors
`{ "error": { "code", "message", "retryable" } }`. Body fails validation or isn't valid JSON: `400 invalid_input`. Body over 200 KB: `413 invalid_input`. `ModelError`: `502` / `429` / `504` as in the contract. Unknown `/api` path: `404 not_found`. Anything else: `500 internal_error`, with a generic message.

## Limits and logging
- `RATE_LIMIT_PER_MIN` (default 20) requests per minute per IP that may call the model; `check-claims` in `fast` mode isn't counted. `0` turns it off.
- Each model attempt times out after 30 s (fast tier) or 90 s (smart tier); `LLM_TIMEOUT_MS` overrides both.
- Logs carry a request id, route, status, duration and error code. Request bodies and resume text are never logged (ground rule 6).

## Tests
```bash
npm run typecheck && npm test   # routes tested with a fake ai/, no model calls
```
