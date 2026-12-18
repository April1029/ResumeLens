# Redesign: simplified user journey

Goal: fewer stops between uploading a resume and getting a tailored copy.
Reference screens: `docs/redesign/*.png` (exported from the design canvas).

## New journey

First run: Landing → Upload → Check facts → Job posting → Analyzing → Evidence map → Summary → Profile
Every later job: Profile → Job posting → Analyzing → Evidence map → Summary → Profile

Removed screens: **Add detail** (onboarding step 3) and **Applications**.
New screen: **Edit facts** (opened from the Master row in Profile).

## Changes by file (`client/src`)

### `screens/Intro.tsx` (landing)
- Add a "Sign in to save" link in the top-right of the landing header.
- Remove the "Demo: skip setup and open as a returning user" link.
- Remove the figcaption "Example only, using the sample Lumen Labs posting." (keep the example panel and its "Example" tag).
- Change "About 3 minutes to set up" to "About 2 minutes to set up".

### `screens/Onboarding.tsx`
- `STEPS` becomes `['Upload', 'Check facts', 'Job posting']`.
- Welcome: remove the "Use sample resume (Jordan Lee)" button, the "Demo: skip setup…" link, and the "Fill with sample" button in the paste area. Rename "Or paste text instead" to "Paste text instead". The upload hint reads "PDF, DOCX or TXT, up to 5 MB" (no prototype note).
- ReviewFacts: Continue goes straight to the job posting step (dispatch `finishOnboarding`), not to `detail`.
- Delete the `AddDetail` component and the `'detail'` step (also remove it from `OnboardingStep` in `state/store.tsx` and from the step-index map).

### `screens/NewTailoring.tsx`
- Remove the "Demo: use sample posting" button and the "Prototype: any link or text reads as the Lumen Labs sample" line.
- On a first run, show the 3-step stepper with Upload and Check facts done and Job posting current. Hide it for later tailorings (needs a flag in the store, e.g. `firstRun`).

### `screens/tailor/Summary.tsx`
- Keep: title + company/role, "Your Master resume is unchanged", Accepted / Edited / Skipped counts, "What changed" list, edited copy on the right with "N changes applied" chip and "Compare with Master".
- Remove: "Reused from your fact bank" block, "Be ready to explain" block, "Save & mark as applied", "Copy text", "Download .txt".
- "Name this copy" card now has: name input, **Export PDF**, **Export DOCX**, and a primary **Save to Profile** button, plus a "Back to review" link.
- Save to Profile saves the version with no application and lands on Profile with a status message: Saved "<name>" to your resumes.

### `App.tsx` and `screens/Applications.tsx`
- Remove the Applications tab from `TABS`; nav is Profile | Tailor.
- Delete `Applications.tsx` and its route. In the `saveVersion` reducer, always go to `view: 'profile'`.

### `screens/Profile.tsx`
- Show only: heading "Your resumes", a primary **New tailoring** button, and the list of resumes (Master marked Default, newest copy marked New), each row with View and Export.
- On the Master row only, add an **Edit facts** link that opens the Edit facts screen.
- Remove: fact bank list, learning list, recent applications.

### Edit facts (new screen)
- Reuse the fact groups from the onboarding Check facts step, inside the app shell (Profile tab active), with no setup stepper.
- Top: "Back to Profile" link. Heading "Your facts", text: "Every suggestion is checked against these facts. Fixes apply to your next tailoring; copies you already saved stay as they are."
- Each group has an **Edit** button (no "Looks right"). Bottom: **Add a fact** and a primary **Save facts** button that returns to Profile.

### `screens/tailor/Tailor.tsx` (gap card)
- In `GapBody`, remove the "Plan to learn it" button. Gaps offer only "Reframe a related skill" and "Add a real experience".
- Change the Explore gaps note to "Optional. Nothing found yet; add a real experience if you have one."
- Remove the learning list entirely: `learning` state, `addLearning` / `removeLearning` actions in `state/store.tsx`, the `LearningItem` usage, and the "On your learning list" block in `Summary.tsx`.

### Remove all demo content
- Delete every demo entry point: `returningUser` action and its links, "Demo:" buttons, "Fill with sample", "Use sample resume", "Use sample posting", and any "Prototype: …" or "in this prototype" helper text.
- Rename "Reset demo" to "Start over" if it still exists.
- Screens must read real user data from the API (`lib/api.ts`). Remove `data/demo.ts` and `data/logs.tsx` imports once nothing needs them; if something still depends on them, list it and ask before deleting.

## Unchanged
Check facts during setup, Analyzing (`LiveLog`), and the Evidence map workspace apart from the gap card change above (`screens/tailor/Tailor.tsx`, `SuggestionCard.tsx`, `ChatPanel.tsx`).

## Decisions (settled)
1. "Plan to learn it" and the learning list are removed.
2. Facts are edited through the "Edit facts" link on the Master row in Profile.
3. "Be ready to explain" is removed from Summary, with no replacement.
4. All demo content is removed.

## Done when
- `npm run build` and `npm run lint` pass in `client/`.
- Server tests pass (`server/test/client-e2e.test.ts` may reference removed UI; update it).
- Clicking through the first-run and later-job journeys matches the reference screens.
- Searching `client/src` for "demo", "sample" and "prototype" finds no user-facing text.
