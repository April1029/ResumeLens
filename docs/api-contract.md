# ResumeLens API contract (draft v0.2)

Status: **proposal for team review.** The AI side is implemented as plain functions in [`ai/`](../ai/README.md) (one per endpoint), and the HTTP routes in [`server/`](../server/README.md); storage and the client wiring are not built yet. The fictional test scenario lives in `shared/fixtures/demo.ts`.

All request and response bodies are JSON. Types named here (`Fact`, `ResumeDoc`, `Requirement`, `Suggestion`, `Gap`, `Trim`, `EvidenceState`) are the ones in [`shared/types.ts`](../shared/types.ts). They are the contract: if the server returns these shapes, the existing UI works with few changes.

| # | Endpoint | Replaces in the prototype | Used by |
|---|---|---|---|
| 1 | `POST /api/parse-resume` | `PARSED_FACTS`, `MASTER_DOC`, `PARSE_LOG` | Onboarding |
| 2a | `POST /api/extract-requirements` | `REQUIREMENTS` on the "Check what we found" step | New tailoring |
| 2 | `POST /api/analyze-posting` | `REQUIREMENTS`, `SUGGESTIONS`, `GAPS`, `TRIMS` | New tailoring |
| 3 | `POST /api/chat` | `CHAT_SCRIPT`, `CHAT_FACT`, `CHAT_SUGGESTION` | Gap chat panel |
| 4 | `POST /api/check-claims` | regex `checkClaims` in `lib/resume.ts` | Editing a suggestion |
| 5 | `POST /api/detail-questions` and 5b `POST /api/extract-fact` | `DETAIL_QUESTIONS` | Onboarding detail step |
| 6 | `POST /api/fetch-posting` | the scripted "Reading the job posting" log | Job posting step |
| 7 | `POST /api/extract-text` | the upload button reading `RESUME_TEXT` | Onboarding upload |
| 8 | `/api/auth/*`, `/api/me/*` | the in-memory store (`state/store.tsx`): data now survives a reload | Accounts, Profile, Applications |

## Ground rules (apply to every endpoint)

These are the product's promises, so the **server enforces them in code**, not only in the prompt.

1. **No fact, no suggestion.** Every suggestion cites fact ids in `sources`. If any id is not in the `facts` the client sent, the server drops that suggestion before responding.
2. **The AI never writes to the resume.** The server only returns proposals. Applying them stays in the client (`applyDecisions`).
3. **Only the user's words become facts.** A new fact's `details` must restate what the user said, nothing added.
4. **Flag anything stronger than the facts.** Strong verbs ("led", "managed"), scale words ("hundreds"), and numbers that do not appear in the cited facts must produce a `flag`. A fact that negates a word ("was not the team lead") does not support it. A number derived from the facts counts as supported: "3 other students" supports "team of 4". `[placeholders]` are ignored by the check. The server runs a deterministic check on every suggestion after the model returns it, regardless of what the model said.
5. **Ids that point into the document must exist.** `op.bulletId`, `op.entryId`, `op.removeEntryId`, `sources`, `reqIds`, and `Trim.bulletId` are checked against the `doc`, `facts`, and `requirements` in the request.
6. **Minimal data to the AI provider.** Send only what the call needs. Never log resume text.

### Error shape

```json
{ "error": { "code": "invalid_input | model_error | model_output_invalid | rate_limited | timeout", "message": "human-readable", "retryable": true } }
```

- `400` for `invalid_input` (empty text, text over 30,000 characters, missing fields, body that is not JSON). `413` with `invalid_input` when the body is over 200 KB.
- `502` for `model_error` or `model_output_invalid` (the model's output still failed validation after one automatic retry).
- `429` / `504` for `rate_limited` / `timeout`. `429 rate_limited` is also returned by the server's own per-IP limit.
- `404 not_found` for an unknown `/api` path; `500 internal_error` for a server bug (generic message, details only in server logs).
- In code: `InputError` (400) and `ModelError` with `code` (`model_error`, `model_output_invalid`, `rate_limited`, `timeout`) are thrown by the functions in `ai/`; the route layer maps them to the statuses above.
- The client shows a plain-language message and keeps the user's input. It never falls back to invented content.

---

## 1. `POST /api/parse-resume`

Turns resume text into a fact bank plus a structured master resume.

**Request**

```json
{ "resumeText": "Jordan Lee\njordan.lee@example.edu | ...\n\nEDUCATION\n..." }
```

File upload (PDF/DOCX to text) happens before this call. For now the client sends pasted text.

**Response `200`**

```json
{
  "facts": [ /* Fact[] */ ],
  "doc":   /* ResumeDoc */ {},
  "warnings": ["Could not read the date range for 'Campus Bus Tracker'."]
}
```

**Rules**

- `facts[].origin` is always `"resume"`.
- Fact ids follow the prototype: `ED1`, `C1..Cn` (courses, `parentId: "ED1"`), `E1..`, `P1..`, `A1..`, and skills `K-LANG`, `K-TOOLS`.
- `details` are copied from the resume, not paraphrased.
- Every `doc` entry and bullet has a `factId` that exists in `facts`. Bullet `text` is **verbatim** from the resume.
- `warnings` lists anything the parser was unsure about. Optional, may be empty.

---

## 2a. `POST /api/extract-requirements`

Reads the posting only (no resume) so the user can check the requirements before anything is compared: switch required / nice-to-have, remove misreads. Fast model.

**Request** `{ "postingText": "...", "company": "optional", "role": "optional" }`

**Response `200`**

```json
{ "company": "Lumen Labs", "role": "Software Engineering Intern", "requirements": [ { "id": "R1", "text": "Experience building REST APIs", "short": "REST APIs", "type": "required" } ] }
```

- At most 12 requirements, ids `R1..Rn` in posting order, duplicates merged. Type `PostingRequirement` in `shared/types.ts`.
- `company` / `role` are `""` when the posting doesn't say (the request's values win when given).
- `400 invalid_input` when no requirements are found ("Check that the text is the job posting").

The client sends the edited list to endpoint 2 as `requirements`.

## 2. `POST /api/analyze-posting` (core)

Extracts requirements from the posting, matches each to evidence, drafts suggestions, and proposes gap options and lines to trim.

**Request**

```json
{
  "postingText": "We're looking for an intern ...",
  "company": "Lumen Labs",
  "role": "Software Engineering Intern, Summer 2027",
  "facts": [ /* Fact[]  the user's confirmed fact bank */ ],
  "doc":   /* ResumeDoc  the version the user is tailoring from */ {},
  "requirements": [ /* PostingRequirement[]  optional: the list the user confirmed after 2a */ ]
}
```

`company` and `role` are optional; if missing the server extracts them from the text.

When `requirements` is sent (1 to 12, unique ids), the response's `requirements` are **exactly that list, in that order, with the user's `text`, `short` and `type`**; the model only decides `base`, `evidence` and `note`. The server enforces this: a requirement the model adds is dropped (with any suggestion that targets only it), and one it skips comes back as `base: "none"` with the note "Not checked this time. Compare again to check it." Without `requirements` the model extracts them itself, as before.

**Response `200`**

```json
{
  "company": "Lumen Labs",
  "role": "Software Engineering Intern, Summer 2027",
  "requirements": [ /* Requirement[] */ ],
  "suggestions":  [ /* Suggestion[] */ ],
  "gaps":         [ /* Gap[] */ ],
  "trims":        [ /* Trim[] */ ]
}
```

**`requirements[]`** (type `Requirement`)

| Field | Server behavior |
|---|---|
| `id` | `R1..Rn`, in posting order |
| `text` | the requirement as written in the posting |
| `short` | 1 to 3 words for chips (e.g. "REST APIs") |
| `type` | `"required"` or `"nice"` |
| `base` | `EvidenceState`. The server downgrades `on`, `clearer` or `bank` to `none` when `evidence` has no existing fact id. `on`: clear evidence on the resume. `clearer`: on the resume but weakly stated. `bank`: only in the fact bank. `none`: nothing |
| `evidence` | fact ids that support it (empty when `none`) |
| `resolvedBy` | **computed by the server**: ids of suggestions that, if accepted, would make this requirement `on` |
| `note` | one plain sentence on why this state |
| `needs`, `fallback`, `unlockedBy` | **omit.** They only exist for the scripted demo. The client uses `base` directly |

Equivalent skills count as evidence. GitHub pull requests satisfy "code review through merge requests"; GitHub Actions satisfies "GitLab CI". Do not report a different tool name as a missing skill.

**`suggestions[]`** (type `Suggestion`)

| Field | Rule |
|---|---|
| `id` | `S-1..S-n`, unique. The server drops duplicates |
| `reqIds` | requirements it targets (all must exist) |
| `sources` | **required, at least one**, fact ids the edit is based on |
| `current` / `suggested` | `current` is **overwritten by the server with the real bullet text** for `replace`, so the diff is always honest. `suggested` is the proposed text |
| `why` | one or two plain sentences, written for the user |
| `kind` | `"wording"` only rewords or reorders what the resume already says. `"detail"` makes explicit something the resume does not say |
| `claimCheck` | a yes/no question the user must answer before accepting. Required when `kind` is `"detail"`, **unless the suggestion has a `flag` or its text contains a `[placeholder]`** (the user already has to act; this matches `SuggestionCard`). Omitted for `"wording"` |
| `fromBank` | `true` when `sources` come only from the fact bank and not the resume |
| `op` | `replace` (`bulletId` exists in `doc`), `add` (`entryId` exists), or `swap` (replace a whole entry with a bank fact; only when `fromBank`) |
| `flag` | set when the text is stronger than the sources. `{ kind: "stronger" or "unsupported", message, saferText }`. `saferText` is always provided and must itself pass the claim check |

Placeholders: if a number would help but is not in the facts, use `[number]` in `suggested`. The client forces the user to fill it in or delete it. Never guess a number.

**`gaps[]`** (type `Gap`): one per requirement whose `base` is `bank` or `none` **and that no suggestion resolves** (a `bank` requirement with a suggestion, such as React via a `swap`, needs no gap).
`reframe.possible` is `true` only for a real, honest equivalent (Docker is related to, but is not, Kubernetes). `reframe.text` states the honest limit. `learn` is a concrete next step. Never propose wording that claims the skill.

**`trims[]`** (type `Trim`): up to 8 `bulletId`s ordered from least to most useful for this posting, each with a `reason`. Used by "Make room"; the client decides how many to hide.

**Limits:** at most 12 requirements and 14 suggestions. Target response time under 20 seconds; the client shows progress while waiting.

**Progress (optional):** send `Accept: text/event-stream` to get server-sent events instead of one JSON body:

```
event: progress   data: {"stage":"reading"}     then "comparing" (the model call), then "checking" (server rules)
: ping            (every 10 s, keeps proxies from closing the connection)
event: result     data: { ...the 200 response above... }
event: error      data: {"status":502,"error":{"code":"model_output_invalid","message":"...","retryable":true}}
```

A malformed request is still rejected before the stream starts, as a normal JSON error. In the client: `analyzePosting(input, { onProgress })`.

---

## 3. `POST /api/chat`

One turn of the gap conversation ("Tell me about real experience with AWS"). Can save a new fact and create a suggestion. Never edits the resume.

**Request**

```json
{
  "requirement": { /* Requirement being discussed */ },
  "message": "We actually put ClubHub on AWS for our final demo.",
  "history": [ { "role": "assistant", "text": "..." }, { "role": "user", "text": "..." } ],
  "facts": [ /* Fact[] */ ],
  "doc": /* ResumeDoc */ {},
  "existingSuggestionIds": ["S-1", "S-2"]
}
```

**Response `200`**

```json
{
  "reply": "Thanks. Did you set up the EC2 instance yourself, or did a teammate?",
  "newFact": null,
  "suggestion": null,
  "requirementUpdate": null
}
```

When the user gives enough to save a fact:

```json
{
  "reply": "Saved. Here's a suggestion that uses it.",
  "newFact": { /* Fact, origin "user", parentId set when it belongs to an existing fact */ },
  "suggestion": { /* Suggestion citing newFact.id, fromBank true, with claimCheck */ },
  "requirementUpdate": { "reqId": "R10", "base": "bank", "evidence": ["P1.f"] }
}
```

**Rules**

- If the message is vague, **ask one follow-up and return no fact**. Do not guess.
- `newFact.id` is chosen by the server and must not collide with `facts[].id`. Child facts use `parentId.letter` (e.g. `P1.f`).
- `newFact.details` restate only what the user said.
- `suggestion.id` must not collide with `existingSuggestionIds`. It follows all rules in endpoint 2.
- If the user claims something the resume contradicts, say so in `reply` and save nothing.

> **Front-end change needed:** the client currently reads requirements from the static `REQUIREMENTS` list. `requirementUpdate` needs the session to hold requirements in state so the evidence map can change after a chat.

---

## 3b. `POST /api/gap-bullets`
Explore gaps (redesign): the user answers "What have you done with <requirement>?" once. The answer becomes one fact and 3 bullet points that cite it; the user reviews the pair together. The client no longer uses `/api/chat`.

Request: `{ requirement, answer, facts, doc, existingSuggestionIds? }`

Response:
```ts
{
  needMore: string;            // "" when bullets were written; otherwise one short question to show the user
  fact: Fact | null;           // the saved answer (origin "user"); parentId set when it is part of an existing entry
  suggestions: Suggestion[];   // 3 (fewer only if some fail the server checks), kind "detail", fromBank true, sources [fact.id], reqIds [requirement.id]
  requirementUpdate: { reqId, base: 'bank', evidence: [fact.id] } | null;
}
```
- Placement: work that is part of a resume entry uses `op: { kind: 'add', entryId }`; new work uses `op: { kind: 'entry', sectionId, entryTitle, entryMeta }`, which adds a new entry at the top of that section (all bullet points with the same `entryTitle` go under one heading). The server corrects the model when it attaches new work to an unrelated entry.
- A vague answer saves nothing: `fact` is null, `suggestions` is empty and `needMore` asks for the missing part.

## 4. `POST /api/check-claims`

Runs when the user edits a suggestion's text. Replaces the regex version in `checkClaims`.

**Request**

```json
{
  "text": "Led the ClubHub backend for 200 users",
  "sources": [ /* Fact[]  the facts the suggestion cites */ ],
  "original": "Worked with 3 other students on group project"
}
```

**Response `200`**

```json
{
  "warnings": [
    { "kind": "stronger",  "span": "Led", "message": "“Led” is stronger than your facts. Your fact says you owned the backend." },
    { "kind": "unsupported", "span": "200 users", "message": "The number “200” doesn't appear in your facts." }
  ],
  "addsNewDetail": true
}
```

- `kind`: `"stronger"`, `"unsupported"`, or `"new-detail"` (true but not in the fact bank; the UI then asks "Is this accurate?").
- `addsNewDetail` drives the "Yes, save it to my facts / Yes, just here / Go back" prompt.
- Deterministic rules run first (same word lists as today). The model is called only to catch what rules cannot, such as a paraphrase that changes scope.
- Two speeds: send `"mode": "fast"` (rules only, instant, safe to call on every pause while typing) and `"mode": "full"` (rules plus the model, a few seconds; call it when the user stops editing or leaves the field). Default is `full`. In code: `checkClaimsAI(input, { useModel })`.
- `span` is the shortest words in `text` that cause the warning, not the whole sentence.
- An empty `warnings` array means nothing found, not that the text is verified.

---

## 5. `POST /api/detail-questions`

Follow-up questions during onboarding that draw out specifics the resume leaves out.

**Request**

```json
{ "facts": [ /* Fact[] from parse-resume */ ], "max": 5 }
```

**Response `200`**

```json
{
  "questions": [
    { "id": "Q1", "about": "ClubHub", "targetFactId": "P1", "question": "ClubHub: what did you personally build?" }
  ]
}
```

- Questions are about things that make a resume more concrete: your own role in a team project, scale (how many users), tools actually used, work not listed.
- One question per fact at most. No yes/no questions. Never ask the user to confirm something flattering.
- One thing per question, short, and never presuming anything the facts do not say. Prefer answers that are a number, a tool, or the user's own part.

## 5b. `POST /api/extract-fact`

Turns the user's answer to one question into facts.

**Request**

```json
{
  "question": "ClubHub: what did you personally build?",
  "answer": "I owned the backend: the REST endpoints for events and RSVPs. I wasn't the team lead.",
  "targetFactId": "P1",
  "facts": [ /* Fact[] */ ]
}
```

**Response `200`**

```json
{ "facts": [ /* Fact[], origin "user", parentId "P1", ids not colliding with request facts */ ] }
```

`targetFactId` is optional: omit it when the question is about work that is not on the resume (the new facts then have no `parentId` and ids like `U1`).

Same rule as chat: details restate only what the user said, including limits ("was not the team lead"). The server enforces it: a fact whose text contains a `[placeholder]` or a number the user did not write is rejected (one retry, then dropped). Facts are always shown to the user to confirm in the UI before they count.

---

## 6. `POST /api/fetch-posting`

Turns a job link into posting text. No model call. The client then sends `text` (and `company`, `role`) to `analyze-posting`.

**Request** `{ "url": "https://job-boards.greenhouse.io/lumen/jobs/123" }`

**Response `200`**

```json
{ "url": "https://...", "source": "greenhouse | lever | ashby | workday | smartrecruiters | page", "company": "Lumen Labs", "role": "Software Engineering Intern", "text": "...", "truncated": false }
```

- `company` and `role` may be missing (some pages don't state them). The user can still edit both.
- `truncated` is `true` when the text was cut to 30,000 characters.
- `422 posting_blocked`: a site known to block reading (LinkedIn, Indeed, Handshake, Glassdoor, Wellfound, ZipRecruiter). Nothing is fetched. The client shows the paste box and keeps the link.
- Readers: Greenhouse, Lever, Ashby, Workday (`*.myworkdayjobs.com`, `*.myworkdaysite.com`) and SmartRecruiters through their public JSON endpoints; any other site through its schema.org `JobPosting` data, then page text.
- `422 posting_unreadable`: the site couldn't be read, the page has almost no text (built by JavaScript), or the posting is gone. `retryable` is `true` only for timeouts and server errors.
- `400 invalid_input`: not an http(s) link, or it points at a private address or a custom port.

## 7. `POST /api/extract-text`

Turns an uploaded resume into text for `parse-resume` (open question 4: a separate step). No model call; the file isn't stored.

**Request** `multipart/form-data` with one field, `file`: PDF, DOCX or plain text, at most 5 MB. The type is detected from the file's bytes.

**Response `200`** `{ "kind": "pdf | docx | txt", "text": "...", "pages": 1, "truncated": false }` (`pages` only for PDF). Show `text` to the user to check before parsing.

- `415 unsupported_file`: any other type (images, .doc, …).
- `422 file_unreadable`: broken or password-protected file, a PDF over 20 pages, or no text found (a scanned PDF). The message suggests pasting instead.
- `413 invalid_input`: over 5 MB.

## 8. Accounts and saved data

Decision (open question 5): **accounts with PostgreSQL.** The AI endpoints stay stateless (the client still sends `facts` and `doc` on each call), so the app also works signed out, with data kept in the tab.

**Auth.** Email and password (at least 8 characters). A session is an httpOnly, `SameSite=Lax` cookie scoped to `/api`, valid 30 days; the server stores only a hash of it, and passwords are hashed with scrypt. Sign-up, sign-in and account deletion share a limit of 20 tries per 15 minutes per IP.

| Route | Body | Response |
|---|---|---|
| `POST /api/auth/signup` | `{ email, password }` | `201 { user: { id, email } }` + cookie. `409 email_taken`; `400 invalid_input` with a message to show ("Use at least 8 characters.") |
| `POST /api/auth/login` | `{ email, password }` | `200 { user }` + cookie. `401 invalid_credentials` (same for an unknown email) |
| `POST /api/auth/logout` | | `204`, cookie cleared |
| `GET /api/auth/me` | | `200 { user }`, or `401 not_signed_in` |

**Saved data** (signed in; `401 not_signed_in` otherwise). Item kinds and their types from `shared/types.ts`: `facts` (`Fact`), `versions` (`Version`), `applications` (`Application`), `learning` (`LearningItem`), and `session` (`Session`, one item with id `current`; it may carry the `analysis` result so a reload doesn't analyze again).

| Route | Body | Response |
|---|---|---|
| `GET /api/me/data` | | `200 { facts, versions, applications, learning, session }`, items in the order first saved |
| `PUT /api/me/{kind}/{id}` | the item (its `id` must match the URL) | `200` the item. Create or update |
| `DELETE /api/me/{kind}/{id}` | | `204` (also when it didn't exist) |
| `PUT /api/me/data` | everything, same shape as `GET` | `200` everything. Replaces all saved data in one transaction (import a backup, or the first save after signing up); nothing changes if it fails |
| `GET /api/me/export` | | the same JSON plus `exportedAt`, as a file download |
| `DELETE /api/me` | `{ password }` | `204`. Deletes the account, its sessions and all items. `401 invalid_credentials` for a wrong password |

Every item is validated against its type; a saved tailored version comes back exactly as sent (`changedBy`, `original` included). At most 2,000 items per user. Server without a database: `503 storage_unavailable`.

## Test fixtures

The scripted scenario in `shared/fixtures/demo.ts` (Jordan Lee resume and Lumen Labs posting) is the golden test for endpoint 2. After the real server runs on it, these must hold:

| Check | Expected |
|---|---|
| "Led a team of 4 students" (S-2) | `flag.kind = "stronger"`; `saferText` keeps "owned the backend" |
| "hundreds of riders" (S-7) | `flag.kind = "unsupported"` |
| AWS (R10), Kubernetes (R11) | `base = "none"`; gap `reframe.possible = false` for AWS |
| GitHub PRs vs GitLab merge requests (R5) | not reported as a gap |
| GitHub Actions vs GitLab CI (R8) | `clearer`, resolved by a suggestion that does not claim GitLab |
| Unit tests bullet (S-10) | uses `[number]`, no invented count |
| Every suggestion | `sources` all exist in `facts`; every `op` target exists in `doc` |

## Open questions for the team

1. Backend language and where the routes live. **Built: Node.js + Express in `server/`**, importing `ai/` directly.
2. Which model and provider. **Decided: Gemini** (`LLM_PROVIDER=gemini`, now the default). Cheap extraction uses a "fast" model and `analyze-posting` and `chat` a "smart" one; the key stays in a server environment variable and never in `client/`. Still open: who pays, and whether user tests need a paid key (check Google's current terms on using free-tier requests to improve its products).
3. Does the client or the server own `requirements` after analysis (needed for `requirementUpdate` in `/api/chat`)?
4. PDF/DOCX to text: part of endpoint 1 or a separate upload step? **Built as a separate step**: endpoint 7, `POST /api/extract-text`.
5. Persistence: **decided and built**: accounts with PostgreSQL, endpoint group 8. The AI endpoints stay stateless, so the client re-sends `facts` and `doc` on each call either way.
