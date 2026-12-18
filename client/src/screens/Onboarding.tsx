import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { extractText, parseResume, userMessage } from '../lib/api';
import { TaskSteps, ErrorBox, type TaskStep } from '../components/TaskSteps';
import { advance } from '../lib/progress';
import { FACT_GROUPS, skillChips } from '../lib/facts';
import { FactEditor, FactSummary } from '../components/FactGroups';
import { Stepper } from '../components/Stepper';
import { Intro } from './Intro';
import { Button, Card, Logo } from '../components/ui';
import type { FactCategory } from '../types';
import type { SaveStatus } from '../state/sync';

export function Onboarding({ sync }: { sync: { status: SaveStatus; error: string } }) {
  const { state, dispatch } = useStore();
  if (state.step === 'intro') return <Intro sync={sync} />;
  const idx = { welcome: 0, parsing: 0, review: 1 }[state.step];
  return (
    <div className="min-h-full px-4 py-10">
      <div className="mx-auto max-w-3xl">
        <div className="mb-6 text-center">
          <Logo />
        </div>
        <Stepper
          current={idx}
          // After going back to Upload, the facts already found keep Check facts (and Job posting, once reached) one click away.
          reachable={state.facts.length ? (state.firstRun ? 2 : 1) : idx}
          onStep={(i) => (i === 2 ? dispatch({ type: 'finishOnboarding' }) : dispatch({ type: 'goStep', step: i === 0 ? 'welcome' : 'review' }))}
        />
        {state.step === 'welcome' && <Welcome />}
        {state.step === 'parsing' && <Parsing />}
        {state.step === 'review' && <ReviewFacts />}
      </div>
    </div>
  );
}

function Welcome() {
  const { dispatch } = useStore();
  const [paste, setPaste] = useState(false);
  const [text, setText] = useState('');
  const [dragging, setDragging] = useState(false);
  const takeFile = (file: File | undefined) => file && dispatch({ type: 'parse', input: { file } });
  return (
    <Card className="p-8">
      <h1 className="text-2xl font-semibold tracking-tight">Start with the resume you already have</h1>
      <p className="mt-2 text-slate-600">
        We’ll turn it into a fact bank: your courses, roles, projects and skills. Every suggestion has to point back to one of these facts. Your original stays as
        your <strong>Master</strong> resume and never changes.
      </p>

      <label
        className={`mt-6 flex cursor-pointer flex-col items-center justify-center border-2 border-dashed border-ink px-6 py-10 text-center hover:bg-accent-soft ${dragging ? 'bg-accent-soft' : 'bg-cream'}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          takeFile(e.dataTransfer.files[0]);
        }}
      >
        <span className="flex h-12 w-12 items-center justify-center border-2 border-ink bg-accent-soft font-display text-2xl" aria-hidden>↑</span>
        <span className="mt-3 font-bold">Drop your resume here, or choose a file</span>
        <span className="mt-1 text-xs text-slate-500">PDF, DOCX or TXT, up to 5 MB</span>
        <input type="file" accept=".pdf,.docx,.txt" className="sr-only" onChange={(e) => takeFile(e.target.files?.[0])} />
      </label>

      <div className="mt-5 text-center">
        <button className="text-sm font-bold underline decoration-2 underline-offset-2 hover:text-accent-strong" onClick={() => setPaste((p) => !p)} aria-expanded={paste}>
          {paste ? 'Hide the text box' : 'Paste text instead'}
        </button>
      </div>
      {paste && (
        <div className="mt-3">
          <textarea
            aria-label="Resume text"
            className="h-48 w-full rounded-lg border border-ink p-3 font-mono text-xs"
            placeholder="Paste your resume text…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="mt-2 flex justify-end">
            <Button size="sm" variant="primary" disabled={!text.trim()} onClick={() => dispatch({ type: 'parse', input: { text } })}>Parse this text</Button>
          </div>
        </div>
      )}

      <p className="mt-6 rounded-xl border-2 border-ink bg-blue-soft p-3 text-sm">
        <strong>Privacy.</strong> Your resume and facts are stored in your account only. Only the text needed for each analysis goes
        to our AI provider.
      </p>
    </Card>
  );
}

function Parsing() {
  const { state, dispatch } = useStore();
  // Nothing to parse (e.g. after a reload mid-parse): back to Upload.
  useEffect(() => {
    if (!state.parseInput) dispatch({ type: 'goStep', step: 'welcome' });
  }, [state.parseInput, dispatch]);
  return (
    <Card className="mx-auto max-w-lg p-8">
      <h1 className="mb-5 text-xl">Building your fact bank</h1>
      {state.parseInput && <LiveParse input={state.parseInput} />}
    </Card>
  );
}

const PARSE_STEPS = ['Reading your file', 'Finding your education, roles, projects and skills', 'Building your fact bank'];

/** Upload or pasted text -> extract-text -> parse-resume, with real progress. */
function LiveParse({ input }: { input: { file: File } | { text: string } }) {
  const { dispatch } = useStore();
  const [steps, setSteps] = useState<TaskStep[]>(advance(PARSE_STEPS, 'file' in input ? 0 : 1));
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    (async () => {
      try {
        setError('');
        let text: string;
        const done: Record<number, string> = {};
        if ('file' in input) {
          setSteps(advance(PARSE_STEPS, 0));
          const r = await extractText(input.file, { signal: ctl.signal });
          text = r.text;
          done[0] = `Read ${r.pages ? `${r.pages} page${r.pages === 1 ? '' : 's'}` : 'your file'}${r.truncated ? ' (long file: only the first part was used)' : ''}`;
        } else text = input.text;
        setSteps(advance(PARSE_STEPS, 1, done));
        const parsed = await parseResume({ resumeText: text }, { signal: ctl.signal });
        const top = parsed.facts.filter((f) => !f.parentId);
        done[1] = `Found ${top.length} items across ${new Set(top.map((f) => f.category)).size} sections`;
        setSteps(advance(PARSE_STEPS, 2, done));
        setSteps(advance(PARSE_STEPS, 3, { ...done, 2: 'Fact bank ready for you to check' }));
        setTimeout(() => !ctl.signal.aborted && dispatch({ type: 'parsed', facts: parsed.facts, doc: parsed.doc }), 500);
      } catch (e) {
        if (!ctl.signal.aborted) setError(userMessage(e));
      }
    })();
    return () => ctl.abort();
  }, [input, attempt, dispatch]);

  if (error)
    return (
      <ErrorBox message={error}>
        <Button size="sm" variant="primary" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
        <Button size="sm" onClick={() => dispatch({ type: 'goStep', step: 'welcome' })}>Choose another file</Button>
      </ErrorBox>
    );
  return <TaskSteps steps={steps} />;
}

function ReviewFacts() {
  const { state, dispatch } = useStore();
  const confirmed = new Set(state.confirmedGroups);
  const [editing, setEditing] = useState<FactCategory | null>(null);

  const toggle = (c: FactCategory) => {
    dispatch({ type: 'confirmGroup', cat: c });
    setEditing(null);
  };

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight">Check what we found</h1>
        <p className="mt-1 text-slate-600">
          Suggestions are checked against these facts, so a mistake here would carry into every suggestion. Takes about 30 seconds.
        </p>
      </div>
      <div className="space-y-3">
        {FACT_GROUPS.map(({ cat, label }) => {
          const facts = state.facts.filter((f) => f.category === cat);
          const ok = confirmed.has(cat);
          return (
            <Card key={cat} className={`p-4 ${ok ? 'bg-found-soft' : ''}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">
                  {label} <span className="text-sm font-normal text-slate-500">· {cat === 'skill' ? skillChips(facts).length : facts.filter((f) => !f.parentId).length}</span>
                </h2>
                <div className="flex gap-2">
                  {ok ? (
                    <span className="inline-flex items-center gap-1 border-2 border-ink bg-found px-2 py-0.5 text-sm font-bold">✓ Confirmed</span>
                  ) : (
                    <Button size="sm" variant="primary" onClick={() => toggle(cat)}>Looks right</Button>
                  )}
                  <Button size="sm" onClick={() => setEditing(editing === cat ? null : cat)} aria-expanded={editing === cat}>
                    {editing === cat ? 'Done' : 'Fix'}
                  </Button>
                </div>
              </div>
              {editing === cat ? (
                <div className="mt-3 space-y-3">
                  {facts.map((f) => (
                    <FactEditor key={f.id} fact={f} onChange={(fact) => dispatch({ type: 'updateFact', fact })} />
                  ))}
                </div>
              ) : (
                <FactSummary cat={cat} facts={facts} />
              )}
            </Card>
          );
        })}
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button onClick={() => dispatch({ type: 'goStep', step: 'welcome' })}>← Back</Button>
        <p className="text-sm text-slate-500">
          {confirmed.size} of {FACT_GROUPS.length} groups confirmed · Saved as your Master resume.
        </p>
        <Button className="ml-auto" variant="primary" onClick={() => dispatch({ type: 'finishOnboarding' })}>Continue</Button>
      </div>
    </div>
  );
}

