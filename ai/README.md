# ResumeLens AI module

Implements the five endpoints in [`docs/api-contract.md`](../docs/api-contract.md) as plain async functions. The backend only wires routes to them:

```ts
import { parseResume, analyzePosting, chat, checkClaimsAI, detailQuestions, extractFact, InputError, ModelError } from '../ai/src';
```

| Function | Endpoint | Model tier |
|---|---|---|
| `parseResume` | `/api/parse-resume` | fast |
| `analyzePosting` | `/api/analyze-posting` | smart |
| `chat` | `/api/chat` | smart |
| `checkClaimsAI` | `/api/check-claims` (rules first, model optional) | fast |
| `detailQuestions`, `extractFact` | `/api/detail-questions`, `/api/extract-fact` | fast |

Errors: `InputError` → 400; `ModelError` carries `code` (`model_error`, `model_output_invalid`, `rate_limited`, `timeout`) → 502/429/504.

## Layout
- `src/schemas.ts` zod schemas; `satisfies z.ZodType<…>` fails the build if `client/src/types.ts` drifts.
- `src/validate.ts` the ground rules, enforced in code after the model answers (unknown ids dropped, flags added, `[number]` placeholders ignored, `resolvedBy` computed).
- `src/prompts.ts`, `src/tasks.ts`, `src/llm.ts` (Anthropic or Gemini, chosen by `LLM_PROVIDER`).

## Run
```bash
cd ai && npm install
npm run typecheck && npm test   # offline
npm run golden                  # offline: demo suggestions through the server rules
cp .env.example .env            # add a key, then:
npm run golden:live             # real model on Jordan Lee + Lumen Labs, checks the contract fixtures
```

## Notes
- Types are imported from `../client/src/types` for now. Move to a shared folder once the team agrees.
- `detail` suggestions need a `claimCheck` unless they carry a `flag` or a `[placeholder]` (same rule as `SuggestionCard`). The contract text says "required when detail"; update it to match.
- Derived numbers: "3 other students" supports "team of 4".
- Live model calls and the Gemini JSON-schema path are written but not yet run (no key available when this was built).
