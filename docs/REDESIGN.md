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

### Going back during setup
Reference: `03_check_facts.png` and `04_job_posting.png`.
- Check facts and Job posting each get a secondary **← Back** button at the bottom left (Back on Job posting goes to Check facts; Back on Check facts goes to Upload). Going back keeps everything already entered.
- Completed steps in the setup stepper (the ✓ ones) are links to that step.
- For a later tailoring started from Profile (no stepper), Back on Job posting goes to Profile.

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
- Each group has an **Edit** button (no "Looks right"). Bottom: **← Back** (to Profile, discards unsaved changes after a confirm if anything changed), **Add a fact**, and a primary **Save facts** button that returns to Profile.

### `screens/tailor/Tailor.tsx` (evidence map summary)
- Remove the four summary boxes (On resume / Could be clearer / In your bank / No evidence yet) and the line "All N required items have evidence. N to review".
- Replace them with one sentence under the "Evidence map" heading, bold first part plus a lighter second part, for example: **"You meet both required items."** "1 suggested edit is waiting." When some required items lack evidence: **"You have evidence for 4 of 6 required items."** When nothing is pending: "All suggestions reviewed."
- The sections below (Review suggestions, Explore gaps, Already covered) stay as they are; each requirement keeps its status icon and label.

### `screens/tailor/Tailor.tsx` + `ChatPanel.tsx` (gaps: simpler flow)
Reference: `06b_gap_tell_us.png` (input) and `06c_gap_bullets.png` (result).
- Replace the gap options (Reframe a related skill, Add a real experience chat, Plan to learn it) with one simple form per gap requirement:
  - Text: "Not on your resume yet. Share a little about any related experience, and we'll write resume bullet points for you to review."
  - Label: "What have you done with <requirement>?" and one textarea (placeholder: "A project, course, internship or hackathon. What did you build or use, and what was your part?").
  - Hint: "Only include things you've actually done. We never add skills you don't have."
  - Buttons: primary **Write bullet points**, text button **Skip this one**.
- On submit: save the answer as a fact, then generate 1–3 bullet points from it and show them right below as suggestion cards (each shows "Adds to <section · entry>", the bullet text, and Accept / Edit / Skip).
- The requirement's status changes to "You have it, not on this resume". A small note shows the saved answer with a **Change answer** link.
- Remove the chat panel (`ChatPanel.tsx`) and the reframe option. Remove the learning list entirely: `learning` state, `addLearning` / `removeLearning` actions in `state/store.tsx`, the `LearningItem` usage, and the "On your learning list" block in `Summary.tsx`.
- Change the Explore gaps note to "Optional. Tell us about real experience and we'll write the bullet points."

### `screens/tailor/SuggestionCard.tsx`
Reference: `06d_suggestion_cards.png`.
- Remove the "Based on" row (fact ID chips and fact titles) from every card. Keep the change, the "Why:" line and Accept / Edit / Skip.
- Remove the "Is this true?" checkbox and its "Tick 'Is this true?' to accept" hint. "Adds detail" cards can be accepted directly.
- Keep the `[placeholder]` rule (Accept stays locked until it is filled or removed) and the red "Stronger than your facts" flag.

### Account dialog
Reference: `08c_account_dialog.png`.
- The dialog shows only "Signed in as <email>" and **Sign out**. Remove **Download my data** and **Delete my account…**.
- Upload screen privacy note: remove "and you can delete them anytime" (no in-app delete any more).

### Remove all demo content
- Delete every demo entry point: `returningUser` action and its links, "Demo:" buttons, "Fill with sample", "Use sample resume", "Use sample posting", and any "Prototype: …" or "in this prototype" helper text.
- Rename "Reset demo" to "Start over" if it still exists.
- Screens must read real user data from the API (`lib/api.ts`). Remove `data/demo.ts` and `data/logs.tsx` imports once nothing needs them; if something still depends on them, list it and ask before deleting.

## Unchanged
Check facts content during setup (apart from Back), Analyzing (`LiveLog`), and the Evidence map workspace apart from the summary and gap card changes above (`screens/tailor/Tailor.tsx`, `SuggestionCard.tsx`, `ChatPanel.tsx`).

## Decisions (settled)
- Suggestion cards no longer show "Based on" facts or the "Is this true?" check.
- Gaps use one form that writes bullet points; no chat, no reframe, no learning list.
- The account dialog has Sign out only.
1. "Plan to learn it" and the learning list are removed.
2. Facts are edited through the "Edit facts" link on the Master row in Profile.
3. "Be ready to explain" is removed from Summary, with no replacement.
4. All demo content is removed.

## Done when
- `npm run build` and `npm run lint` pass in `client/`.
- Server tests pass (`server/test/client-e2e.test.ts` may reference removed UI; update it).
- Clicking through the first-run and later-job journeys matches the reference screens.
- Searching `client/src` for "demo", "sample" and "prototype" finds no user-facing text.
