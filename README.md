# ResumeLens

**CS5340 – Human-Computer Interaction · Group 3 (F26_3)**

ResumeLens compares your resume with a job posting. It shows which requirements your resume already has evidence for, suggests edits tied to that evidence, and explains why it made each suggestion. You accept, edit or skip every change; nothing goes onto your resume without your decision.

- **Video:** https://drive.google.com/drive/folders/1KWKvSyaAf7u0FS7_Z4wpmXZ_Ic2Ua3Vy?usp=sharing
- **Repository:** https://github.com/April1029/ResumeLens

## Contents
1. [Project summary](#1-project-summary)
2. [Team members](#2-team-members)
3. [Screenshots](#3-screenshots)
4. [Required software](#4-required-software)
5. [Setup and run](#5-setup-and-run)
6. [The task in the video](#6-the-task-in-the-video)
7. [Sample data](#7-sample-data)
8. [Known problems](#8-known-problems)
9. [Evaluation](#9-evaluation)
10. [Reproducibility check](#10-reproducibility-check)
11. [Credits](#11-credits)
12. [Repository layout](#12-repository-layout)

---

## 1. Project summary
We started with a broad question: how do job seekers (starting with computer science students and early-career engineers) understand, judge and use AI resume suggestions? Six interviews and online research narrowed it to one problem: people don't lack AI rewriting. They lack **evidence** that a change is true, relevant and worth the time.

**Problem statement.** Students and early-career engineers tailoring a resume to a posting can't easily tell which requirements their resume actually supports, or why an AI suggests a change. So they either spend too long tailoring, or accept AI edits they can't verify and may not be true.

**Our concept: evidence-linked review.** We chose it from 12 ideas scored on five criteria (grounded, fast to check, user control, saves time, feasible). We rejected a single fit score (it recreates the "black box" users complained about) and an auto-apply agent (fast, but fails on grounding and control).

**What the app does**
- **Upload once.** Your resume (PDF, DOCX or text) is turned into a list of facts (degree, courses, roles, projects, skills) that you check. Every suggestion has to cite one of these facts.
- **Job posting.** Paste a job link or the posting text. Links from Greenhouse, Lever, Ashby, Workday and SmartRecruiters are read automatically; for sites that block reading (LinkedIn, Indeed) you paste the text.
- **Evidence map.** Your resume on the left; on the right, each requirement marked *On resume*, *Could be clearer*, *In your facts* or *No evidence yet*, in three sections: 1 Review suggestions, 2 Explore gaps, 3 Already covered.
- **Suggestion cards** show the exact words that change and why. `[placeholders]` must be filled in or removed; wording that goes beyond your facts gets a red flag and a safer alternative.
- **Gaps.** ResumeLens never writes in a skill you don't have. For a gap it asks one question; if you have real experience, your answer is saved as a fact and turned into 3 bullet points you review together.
- **Summary.** What changed, a side-by-side compare with the original, **Export PDF / Export DOCX**, and **Save to Profile**. Your Master resume is never changed.
- **Profile.** All your saved copies, plus **Edit facts**. With an account, your work is saved between visits.

**Project phases**

| Phase | Focus | Status |
|---|---|---|
| 1 | Background research, competitor analysis (Jobscan, Teal, chatbots, career services), stakeholders, plan | ✅ Done |
| 2 | 6 semi-structured interviews (P1–P6) and online research | ✅ Done |
| 3 | Synthesis, problem definition, ideation, prototype, usability testing, working app | ✅ Done |

Research findings, in short: tailoring is incremental and minimized; users can't tell whether their changes work ("a black box", P1); truthfulness is a line users draw themselves ("sound strong but still true", P5); a missing keyword isn't always a missing skill (GitHub vs GitLab); trust depends on explanation.

## 2. Team members
- Jingjing Ji
- Chanyuan Liu
- Weisi Chen
- Zhuoying Xue

## 3. Screenshots
The main screens of the journey (full set in [`docs/redesign/`](docs/redesign/)).

| | |
|---|---|
| **Landing** ![Landing](docs/redesign/01_landing.png) | **Upload** ![Upload](docs/redesign/02_upload.png) |
| **Check facts** ![Check facts](docs/redesign/03_check_facts.png) | **Job posting** ![Job posting](docs/redesign/04_job_posting.png) |
| **Evidence map** ![Evidence map](docs/redesign/06_evidence_map.png) | **Suggestion cards** ![Suggestion cards](docs/redesign/06d_suggestion_cards.png) |
| **Gap → bullet points** ![Gap bullets](docs/redesign/06c_gap_bullets.png) | **Review summary** ![Summary](docs/redesign/07_review_summary.png) |
| **Profile** ![Profile](docs/redesign/08_profile.png) | **Edit facts** ![Edit facts](docs/redesign/08b_edit_facts.png) |

## 4. Required software

| Software | Version | Notes |
|---|---|---|
| **Node.js** | **22 LTS** (20 or newer works; also tested on 25.9) | https://nodejs.org. Includes npm |
| npm | 10 or newer | Comes with Node.js |
| Git | any recent version | To clone the repo |
| A web browser | recent Chrome, Edge, Firefox or Safari | |
| **Gemini API key** | free tier is enough | See [step 3](#step-3-get-a-gemini-api-key). Without it, see [Running without a key](#running-without-a-key) |
| Docker | 24 or newer | *Optional*, only for the one-container option |

No database install is needed: the server uses an embedded PostgreSQL (PGlite) that stores data in `server/.data/`.

Main libraries (exact versions are pinned in the `package-lock.json` files): React 18.3.1, Vite 5.4.21, TypeScript 5.6.3, Tailwind CSS 3.4.17, Express 5.3.0, PGlite 0.6.3, @google/genai 1.52.0, zod 4.6.7, tsx 4.23.16.

**Dependency files:** [`client/package.json`](client/package.json), [`server/package.json`](server/package.json), [`ai/package.json`](ai/package.json), each with its `package-lock.json`.

## 5. Setup and run
The app has three parts: `client/` (the web page), `server/` (the API) and `ai/` (prompts and AI rules, used by the server). You run the server and the client in two terminals.

### Step 1: Install Node.js
Install Node.js 22 LTS from https://nodejs.org, then check it in a terminal:
```bash
node -v    # v22.x (v20 or newer is fine)
npm -v
```

### Step 2: Get the code and install dependencies
```bash
git clone https://github.com/April1029/ResumeLens.git
cd ResumeLens
cd ai && npm install && cd ..
cd server && npm install && cd ..
cd client && npm install && cd ..
```
All three `npm install` commands are needed (the server imports code from `ai/`).

### Step 3: Get a Gemini API key
1. Go to **Google AI Studio**: https://aistudio.google.com/apikey and sign in with a Google account.
2. Click **Create API key** and copy it. The free tier is enough for this project; no payment is needed.

### Step 4: Add the key to a `.env` file
```bash
cd server
cp .env.example .env
```
Open `server/.env` in a text editor and paste your key after `GEMINI_API_KEY=`:
```
GEMINI_API_KEY=your-key-here
```
Never commit `.env` (it is git-ignored). We don't include any keys in this repo; `server/.env.example` and `ai/.env.example` list every setting.

### Step 5: Start the server (terminal 1)
```bash
cd server
npm run dev
```
Wait for the line `ResumeLens server on http://localhost:8787 (provider: gemini, …)`. Check it in a browser: http://localhost:8787/api/health should show `"keyConfigured": true`.

### Step 6: Start the client (terminal 2)
```bash
cd client
npm run dev
```
Open the link it prints: **http://localhost:5173**. Keep both terminals open while you use the app.

### Step 7: Try it
Follow [the task in the video](#6-the-task-in-the-video) with the files in [`sample-data/`](sample-data/).

To stop, press `Ctrl+C` in both terminals. To start over in the app, use **Start over** (top right). To erase all saved accounts, stop the server and delete `server/.data/`.

### Option: one container with Docker
```bash
docker build -t resumelens .
docker run -p 8787:8787 -e GEMINI_API_KEY=your-key-here resumelens
```
Then open http://localhost:8787 (the server serves both the page and the API).

### Running without a key
If you can't get a Gemini key:
- The app still opens and the server starts, but the steps that need the AI (reading your resume, analyzing the posting) show an error.
- [`sample-data/expected-output.md`](sample-data/expected-output.md) shows what each screen should show for the sample data, and the screenshots above show the same run.
- The offline checks run the AI rules on the team's reference answer with no key and no internet:
  ```bash
  cd ai && npm test && npm run golden      # ends with "all checks passed"
  cd ../server && npm test                 # fake AI, fake network, in-memory database
  ```

### Troubleshooting
| Problem | Fix |
|---|---|
| `npm run dev` in `server/` fails with "Cannot find module" from `ai/` | Run `npm install` in `ai/` too |
| Port 5173 or 8787 already in use | Stop the other program, or set `PORT=` in `server/.env` |
| An error when reading the resume or analyzing the posting (`502 model_error`) | Check `GEMINI_API_KEY` in `server/.env`, then restart the server |
| `429 rate_limited` or a slow analysis | Free-tier limits. Wait a minute and try again |
| A job link says it can't be read | Paste the posting text into the same box instead |

## 6. The task in the video
> TODO (team): check that these steps match the video exactly.

**Task:** tailor Jordan Lee's resume to the Lumen Labs Software Engineering Intern posting, without adding anything that isn't true.

1. Open http://localhost:5173 and click **Get started**.
2. **Upload:** upload [`sample-data/jordan-lee-resume.txt`](sample-data/jordan-lee-resume.txt) (or click *Paste text instead* and paste its contents).
3. **Check facts:** look over the facts found in the resume and click **Continue**.
4. **Job posting:** paste the contents of [`sample-data/lumen-labs-posting.txt`](sample-data/lumen-labs-posting.txt) and click **Continue**. Wait for the analysis (about 30–60 seconds).
5. **Evidence map, section 1:** review each suggestion with **Accept**, **Edit** or **Skip**. Fill in or remove any `[number]` placeholder.
6. **Evidence map, section 2:** open a gap (for example *AWS / cloud*), answer the question, and accept, edit or skip the 3 bullet points.
7. Click **Finish review**, give the copy a name, **Export PDF**, then **Save to Profile**.

**Expected result**
- The evidence map finds about 6 required and 5 nice-to-have requirements and says you have evidence for (nearly) all required items.
- Suggestions only reword or add detail to things already in the resume or your facts; React, AWS and Kubernetes stay gaps unless you answer the gap question with real experience.
- The summary lists what changed; the PDF downloads; Profile shows the Master resume (unchanged) and the new copy marked **New**.

Details: [`sample-data/expected-output.md`](sample-data/expected-output.md).

## 7. Sample data
All sample data is fictional.

| File | What it is |
|---|---|
| [`sample-data/jordan-lee-resume.txt`](sample-data/jordan-lee-resume.txt) | Resume of Jordan Lee, a second-year CS student |
| [`sample-data/lumen-labs-posting.txt`](sample-data/lumen-labs-posting.txt) | Lumen Labs internship posting |
| [`sample-data/expected-output.md`](sample-data/expected-output.md) | What the app should show for these two files |
| [`shared/fixtures/demo.ts`](shared/fixtures/demo.ts) | The team's hand-written reference answer (used by tests) |
| [`server/test/fixtures/`](server/test/fixtures/) | The same resume as PDF and DOCX, plus broken files for upload tests |
| [`docs/demo-scenario.md`](docs/demo-scenario.md) | How the scenario was designed |

## 8. Known problems
- **Runs locally only.** It isn't deployed; a `Dockerfile` and `render.yaml` exist but haven't been used for a live site.
- **AI output varies.** Suggestions differ a little between runs, and an analysis takes about 30–60 seconds.
- **Free-tier limits.** The Gemini free tier limits requests per minute; on a busy model it may answer `429` or `503`. The server retries once on a backup model, then shows an error.
- **Some job sites can't be read.** LinkedIn, Indeed, Handshake and Glassdoor block reading, so you paste the text. Pages behind a login can't be read either.
- **Scanned PDFs** (images of text) can't be read; upload a text PDF, DOCX or paste the text. Uploads are limited to 5 MB and 20 PDF pages.
- **Saved data stays on one computer.** Accounts are stored in `server/.data/` on the machine running the server. Without signing in, refreshing the page loses your work.
- **Fonts load from Google Fonts**, so without internet the page falls back to system fonts.
- **Desktop only.** The layout isn't designed for phones.
- TODO (team): add anything else found in testing.

## 9. Evaluation
### Usability testing
> TODO (team): fill in the number of participants, dates and results.

**Method:** moderated think-aloud sessions on the prototype, with the sample scenario so every participant saw the same data.

**Tasks**
1. Tailor the sample resume to the sample posting: review every suggestion (accept, edit or skip).
2. Handle a gap: find a requirement you have no evidence for and decide what to do about it.
3. Find and export the tailored copy you saved.

**Questions after the tasks**
- How confident are you that the changes you accepted are true? Why?
- Did you understand why each suggestion was made?
- Was anything confusing or slower than you expected?
- Would you use this instead of your current way of tailoring a resume?

**Summary of results**

| Finding | What we changed |
|---|---|
| Participants found the job posting step too complicated (different paths for different sites, two paste boxes) | One box takes a link or the text |
| The "Check what we found" requirements list repeated the evidence map | Removed it; analysis goes straight to the evidence map |
| The evidence map was hard to start | Folded into 3 numbered sections, "Start here" on the first |
| Participants wanted to see original vs edited | Added Compare view and a Changes marked / Edited / Original switch |
| Too many steps before getting a tailored copy | Simplified journey ([`docs/REDESIGN.md`](docs/REDESIGN.md)): removed Add detail and Applications, added Back buttons |
| TODO | TODO: success rates, times, ratings |

### Automated tests
Run on every push by GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): type checks and tests for `ai/` and `server/`, the offline golden check on the reference answer, a client build and lint, and a Docker build. All pass on `main`.

## 10. Reproducibility check
> TODO (team): ask a classmate from another team to follow this README on their own computer, then fill this in.

| Tester (other team) | Date | Computer / OS | Result |
|---|---|---|---|
| TODO | TODO | TODO | TODO |

**Problems found and fixed:**
- TODO

## 11. Credits
**AI tools**
- **Google Gemini API** (`gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`) runs the resume parsing, posting analysis, suggestions and gap bullet points in the app.
- **Claude Code** (Anthropic, Claude Opus 5.5) helped write and review code, tests and documentation. Commits it helped with are marked `Co-Authored-By: Claude`. The team reviewed and tested all of it.
- TODO (team): list any other AI tools used (for example for research synthesis, design or the video).

**Outside code and libraries** (all open source, installed through npm; see the `package.json` files)
- Client: React, Vite, TypeScript, Tailwind CSS, pdf-lib (PDF export), docx (DOCX export), ESLint
- Server: Express, express-rate-limit, multer (uploads), unpdf (PDF text), mammoth (DOCX text), PGlite and node-postgres (database), dotenv, tsx
- AI module: @google/genai, @anthropic-ai/sdk (optional provider), zod
- Started from the Vite React + TypeScript template.
- Fonts: Archivo Black and Space Grotesk from Google Fonts (SIL Open Font License).

**Data**
- The sample resume, posting and companies are made up by the team. No real person's data is included.
- Research sources: our 6 interviews, public Reddit threads, industry reports and academic papers (2025–2026), cited in our phase reports.

## 12. Repository layout
```
client/     React web app (screens in src/screens, API calls in src/lib/api.ts)
server/     Express API, accounts, job-link reading, file uploads   → server/README.md
ai/         Prompts, schemas and the rules that check AI output      → ai/README.md
shared/     Types used by all three, and the sample scenario
docs/       API contract, design system, demo scenario, redesign screens
sample-data/  Sample resume, posting and expected output
```
More: [`docs/api-contract.md`](docs/api-contract.md) · [`docs/design-system.md`](docs/design-system.md) · [`docs/REDESIGN.md`](docs/REDESIGN.md)
