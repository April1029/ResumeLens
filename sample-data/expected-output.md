# Expected output for the sample data

Use this to check your run, or as the sample output if you can't get a Gemini key.

**Input:** `jordan-lee-resume.txt` (a fictional second-year CS student) and `lumen-labs-posting.txt` (a fictional internship posting). Nobody in these files is real.

The AI's wording changes from run to run, so match the **pattern** below, not the exact text. The reference answer the team wrote by hand is in [`shared/fixtures/demo.ts`](../shared/fixtures/demo.ts) and explained in [`docs/demo-scenario.md`](../docs/demo-scenario.md).

## 1. Check facts (after upload)
Facts grouped as Education (1 degree, 4 courses), Experience (2 roles: Teaching Assistant, IT Help Desk), Projects (4: ClubHub, Pathfinder Visualizer, Campus Bus Tracker, Personal Finance Tracker), Activities (4) and Skills (9).

## 2. Requirements found in the posting
6 required, 5 nice-to-have:

| Requirement | Type | Expected evidence state |
|---|---|---|
| Python or Java | required | On resume |
| REST APIs | required | Could be clearer (ClubHub only says "made a web app") |
| SQL / relational databases | required | On resume |
| Automated tests | required | On resume |
| Git + code review (GitLab) | required | On resume or Could be clearer (GitHub vs GitLab) |
| Explain technical ideas | required | Could be clearer (TA role) |
| Docker | nice | On resume |
| CI/CD (GitLab CI) | nice | Could be clearer (GitHub Actions does the same job) |
| React | nice | No evidence yet (gap) |
| AWS / cloud | nice | No evidence yet (gap) |
| Kubernetes | nice | No evidence yet (gap) |

The summary sentence under **Evidence map** should say you have evidence for all (or nearly all) required items.

## 3. Typical suggestions
Each card shows the current line, the new line, and a "Why" tied to the posting. Examples of what the reference answer contains:

- `Set up GitHub Actions workflow to run tests on every push` → `Set up a CI pipeline (GitHub Actions) that runs the test suite on every push` (wording only, nothing new claimed)
- `Wrote unit tests for the backend` → `Wrote [number] unit tests covering the Flask backend's API endpoints` (the `[number]` placeholder must be filled in or removed before you can accept)
- `Helped students in office hours` → a line about explaining Python and debugging to students

What must **not** happen: a suggestion that claims React, AWS or Kubernetes experience. Those are gaps, and ResumeLens leaves them as gaps unless you answer the gap question with real experience.

## 4. Gaps
Answering a gap question (for example "I deployed ClubHub to AWS EC2 with Docker Compose" for AWS) saves your answer as a fact and offers 3 bullet points to accept together, edit or skip.

## 5. Summary
Accepted / Edited / Skipped counts, a "What changed" list, the edited copy with the changed lines marked, **Export PDF**, **Export DOCX** and **Save to Profile**. The Master resume stays unchanged.

## Offline check (no key needed)
```
cd ai && npm install && npm run golden
```
Expected output: one `PASS demo S-n passes server rules` line per reference suggestion (S-1 to S-8 and S-10), then `all checks passed`.
