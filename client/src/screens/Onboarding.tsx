import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { detailQuestions, extractFact, extractText, parseResume, userMessage, type DetailQuestion } from '../lib/api';
import { TaskSteps, ErrorBox, type TaskStep } from '../components/TaskSteps';
import { advance } from '../lib/progress';
import { DETAIL_QUESTIONS, RESUME_TEXT } from '../data/demo';
import { PARSE_LOG } from '../data/logs';
import { LiveLog } from '../components/LiveLog';
import { Intro } from './Intro';
import { Button, Card, Chip, Logo } from '../components/ui';
import type { Fact, FactCategory } from '../types';

const STEPS = ['Upload', 'Review facts', 'Add detail', 'Job posting'];

function Stepper({ current }: { current: number }) {
  return (
    <ol className="mb-8 flex flex-wrap items-center justify-center gap-2 text-xs" aria-label="Setup progress">
      {STEPS.map((s, i) => (
        <li key={s} className="flex items-center gap-2" aria-current={i === current ? 'step' : undefined}>
          <span
            className={`flex h-7 w-7 items-center justify-center border-2 border-ink font-bold ${
              i < current ? 'bg-ink text-paper' : i === current ? 'bg-accent' : 'bg-paper text-slate-500'
            }`}
          >
            {i < current ? '✓' : i + 1}
          </span>
          <span className={i === current ? 'font-bold' : 'font-medium text-slate-600'}>{s}</span>
          {i < STEPS.length - 1 && <span className="mx-1 h-0.5 w-6 bg-ink" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

export function Onboarding() {
  const { state } = useStore();
  if (state.step === 'intro') return <Intro />;
  const idx = { welcome: 0, parsing: 0, review: 1, detail: 2 }[state.step];
  return (
    <div className="min-h-full px-4 py-10">
      <div className="mx-auto max-w-3xl">
        <div className="mb-6 text-center">
          <Logo />
        </div>
        <Stepper current={idx} />
        {state.step === 'welcome' && <Welcome />}
        {state.step === 'parsing' && <Parsing />}
        {state.step === 'review' && <ReviewFacts />}
        {state.step === 'detail' && <AddDetail />}
      </div>
    </div>
  );
}

function Welcome() {
  const { dispatch } = useStore();
  const [paste, setPaste] = useState(false);
  const [text, setText] = useState('');
  const [dragging, setDragging] = useState(false);
  const sample = () => dispatch({ type: 'parse', input: null });
  const takeFile = (file: File | undefined) => file && dispatch({ type: 'parse', input: { file } });
  const parseText = () => dispatch({ type: 'parse', input: text.trim() === RESUME_TEXT.trim() ? null : { text } });
  return (
    <Card className="p-8">
      <h1 className="text-2xl font-semibold tracking-tight">Start with the resume you already have</h1>
      <p className="mt-2 text-slate-600">
        We’ll turn it into a <strong>fact bank</strong>: your courses, roles, projects and skills. Every suggestion we make later has to point back to one of
        these facts. It becomes your <strong>Master</strong> resume, which never changes when you tailor.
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
        <span className="mt-3 font-bold">Drop your resume here, or click to choose a file</span>
        <span className="mt-1 text-xs text-slate-500">PDF, DOCX or TXT · up to 5 MB</span>
        <input type="file" accept=".pdf,.docx,.txt" className="sr-only" onChange={(e) => takeFile(e.target.files?.[0])} />
      </label>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={sample}>Use sample resume (Jordan Lee)</Button>
        <Button variant="ghost" onClick={() => setPaste((p) => !p)} aria-expanded={paste}>
          {paste ? 'Hide' : 'Or paste text instead'}
        </Button>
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
          <div className="mt-2 flex gap-2">
            <Button size="sm" onClick={() => setText(RESUME_TEXT)}>Fill with sample</Button>
            <Button size="sm" variant="primary" disabled={!text.trim()} onClick={parseText}>Parse this text</Button>
          </div>
        </div>
      )}

      <p className="mt-6 flex gap-2 rounded-xl border-2 border-ink bg-blue-soft p-3 text-xs font-medium">
        <span className="shrink-0 bg-ink px-1.5 font-bold uppercase text-blue">Privacy</span>
        Your resume and facts are stored in your account only, and you can delete them anytime. We send only the text needed for each analysis to our AI provider.
      </p>

      <div className="mt-6 border-t border-ink pt-4 text-right">
        <button className="text-xs font-bold underline decoration-2 underline-offset-2 hover:text-accent-strong" onClick={() => dispatch({ type: 'returningUser' })}>
          Demo: skip setup and open as a returning user →
        </button>
      </div>
    </Card>
  );
}

function Parsing() {
  const { state, dispatch } = useStore();
  return (
    <Card className="mx-auto max-w-lg p-8">
      <h1 className="mb-5 text-xl">Building your fact bank</h1>
      {state.parseInput ? <LiveParse input={state.parseInput} /> : <LiveLog steps={PARSE_LOG} onDone={() => dispatch({ type: 'parsed' })} />}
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
        setTimeout(() => !ctl.signal.aborted && dispatch({ type: 'parsed', live: { facts: parsed.facts, doc: parsed.doc } }), 500);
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

const GROUPS: { cat: FactCategory; label: string }[] = [
  { cat: 'education', label: 'Education' },
  { cat: 'experience', label: 'Experience' },
  { cat: 'project', label: 'Projects' },
  { cat: 'activity', label: 'Activities' },
  { cat: 'skill', label: 'Skills' },
];

function ReviewFacts() {
  const { state, dispatch } = useStore();
  const [confirmed, setConfirmed] = useState<Set<FactCategory>>(new Set());
  const [editing, setEditing] = useState<FactCategory | null>(null);

  const toggle = (c: FactCategory) => {
    setConfirmed((s) => new Set(s).add(c));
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
        {GROUPS.map(({ cat, label }) => {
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
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          {confirmed.size} of {GROUPS.length} groups confirmed · Saved as your <strong>Master</strong> resume. Your master never changes when you tailor.
        </p>
        <Button variant="primary" onClick={() => dispatch({ type: 'goStep', step: 'detail' })}>Continue</Button>
      </div>
    </div>
  );
}

const skillChips = (facts: Fact[]) => facts.flatMap((f) => f.title.replace(/^[^:]+:\s*/, '').split(',').map((s) => s.trim()));

function FactSummary({ cat, facts }: { cat: FactCategory; facts: Fact[] }) {
  if (cat === 'skill')
    return (
      <div className="mt-3 flex flex-wrap gap-1.5">
        {skillChips(facts).map((s) => (
          <Chip key={s}>{s}</Chip>
        ))}
      </div>
    );
  const top = facts.filter((f) => !f.parentId);
  return (
    <ul className="mt-3 space-y-2">
      {top.map((f) => {
        const kids = facts.filter((k) => k.parentId === f.id);
        return (
          <li key={f.id} className="text-sm">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-medium">{f.title}</span>
              {f.meta && <span className="text-xs text-slate-500">{f.meta}</span>}
              {f.details.length > 0 && <span className="text-xs text-slate-400">· {f.details.length} details</span>}
            </div>
            {kids.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1.5">
                {kids.map((k) => (
                  <Chip key={k.id}>{k.title.replace('Course: ', '')}</Chip>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function FactEditor({ fact, onChange }: { fact: Fact; onChange: (f: Fact) => void }) {
  return (
    <div className="rounded-lg border border-ink p-3">
      <label className="block text-xs font-medium text-slate-500">
        Title
        <input
          className="mt-1 w-full rounded-md border border-ink px-2 py-1.5 text-sm text-slate-900"
          value={fact.title}
          onChange={(e) => onChange({ ...fact, title: e.target.value })}
        />
      </label>
      {fact.category !== 'skill' && fact.category !== 'activity' && !fact.parentId && (
        <label className="mt-2 block text-xs font-medium text-slate-500">
          Details (one per line)
          <textarea
            className="mt-1 h-24 w-full rounded-md border border-ink px-2 py-1.5 text-sm text-slate-900"
            value={fact.details.join('\n')}
            onChange={(e) => onChange({ ...fact, details: e.target.value.split('\n') })}
          />
        </label>
      )}
    </div>
  );
}

function AddDetail() {
  const { state } = useStore();
  return state.mode === 'live' ? <LiveAddDetail /> : <DemoAddDetail />;
}

function DemoAddDetail() {
  const { dispatch } = useStore();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Record<string, 'saved' | 'skipped'>>({});

  const save = (qid: string) => {
    const q = DETAIL_QUESTIONS.find((x) => x.id === qid)!;
    const a = (answers[qid] ?? '').trim();
    if (!a) return;
    const facts = a === q.demoAnswer ? q.creates : q.creates.map((f, i) => (i === 0 ? { ...f, details: [a] } : f));
    dispatch({ type: 'addFacts', facts });
    setStatus((s) => ({ ...s, [qid]: 'saved' }));
  };
  const savedCount = Object.values(status).filter((s) => s === 'saved').length;

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <h1 className="text-2xl font-semibold tracking-tight">A few details your resume doesn’t show</h1>
          <p className="mt-1 text-slate-600">
            Optional, about 2 minutes. You answer once; every future application can use these facts. Skip now and we’ll ask when a posting needs one.
          </p>
        </div>
        <Button onClick={() => dispatch({ type: 'finishOnboarding' })}>Skip for now →</Button>
      </div>
      <div className="space-y-3">
        {DETAIL_QUESTIONS.map((q) => {
          const st = status[q.id];
          return (
            <Card key={q.id} className={`p-4 ${st === 'saved' ? 'bg-found-soft' : st === 'skipped' ? 'opacity-60' : ''}`}>
              <div className="flex items-start justify-between gap-3">
                <label htmlFor={`a-${q.id}`} className="font-medium">{q.question}</label>
                {st && (
                  <span className={`shrink-0 text-xs font-medium ${st === 'saved' ? 'text-emerald-700' : 'text-slate-500'}`}>
                    {st === 'saved' ? `✓ Saved as ${q.creates.map((f) => f.id).join(', ')}` : 'Skipped'}
                  </span>
                )}
              </div>
              {st !== 'saved' && (
                <>
                  <textarea
                    id={`a-${q.id}`}
                    className="mt-2 h-16 w-full rounded-lg border border-ink p-2 text-sm"
                    value={answers[q.id] ?? ''}
                    placeholder="Type a short answer…"
                    onChange={(e) => {
                      setAnswers((s) => ({ ...s, [q.id]: e.target.value }));
                      if (st === 'skipped')
                        setStatus((s) => {
                          const next = { ...s };
                          delete next[q.id];
                          return next;
                        });
                    }}
                  />
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" variant="primary" disabled={!(answers[q.id] ?? '').trim()} onClick={() => save(q.id)}>Save</Button>
                    <Button size="sm" variant="ghost" onClick={() => setStatus((s) => ({ ...s, [q.id]: 'skipped' }))}>Skip</Button>
                    <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setAnswers((s) => ({ ...s, [q.id]: q.demoAnswer }))}>
                      Demo: fill Jordan’s answer
                    </Button>
                  </div>
                </>
              )}
            </Card>
          );
        })}
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">{savedCount} new {savedCount === 1 ? 'fact group' : 'fact groups'} added to your bank</p>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => dispatch({ type: 'finishOnboarding' })}>I’ll add more later</Button>
          <Button variant="primary" onClick={() => dispatch({ type: 'finishOnboarding' })}>Continue to tailoring</Button>
        </div>
      </div>
    </div>
  );
}

type QState = { status: 'open' | 'saving' | 'review' | 'saved' | 'skipped'; answer: string; facts?: Fact[]; error?: string };

/** Live: the server writes questions about the thinnest facts; each answer becomes facts the user confirms. */
function LiveAddDetail() {
  const { state, dispatch } = useStore();
  const [questions, setQuestions] = useState<DetailQuestion[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [qs, setQs] = useState<Record<string, QState>>({});
  const factsRef = useRef(state.facts);
  factsRef.current = state.facts;

  useEffect(() => {
    const ctl = new AbortController();
    detailQuestions({ facts: factsRef.current, max: 5 }, { signal: ctl.signal })
      .then((r) => setQuestions(r.questions))
      .catch((e) => !ctl.signal.aborted && setLoadError(userMessage(e)));
    return () => ctl.abort();
  }, []);

  const set = (id: string, patch: Partial<QState>) => setQs((s) => ({ ...s, [id]: { ...(s[id] ?? { status: 'open', answer: '' }), ...patch } }));

  const submit = async (q: DetailQuestion) => {
    const answer = (qs[q.id]?.answer ?? '').trim();
    if (!answer) return;
    set(q.id, { status: 'saving', error: undefined });
    try {
      const r = await extractFact({ question: q.question, answer, targetFactId: q.targetFactId, facts: state.facts });
      if (!r.facts.length) set(q.id, { status: 'open', error: 'That answer didn’t have a concrete detail to save. Try adding what you did, a tool, or a number.' });
      else set(q.id, { status: 'review', facts: r.facts });
    } catch (e) {
      set(q.id, { status: 'open', error: userMessage(e) });
    }
  };
  const confirm = (q: DetailQuestion) => {
    const facts = qs[q.id]?.facts ?? [];
    dispatch({ type: 'addFacts', facts });
    set(q.id, { status: 'saved' });
  };
  const savedCount = Object.values(qs).filter((s) => s.status === 'saved').length;

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <h1 className="text-2xl font-semibold tracking-tight">A few details your resume doesn’t show</h1>
          <p className="mt-1 text-slate-600">Optional, about 2 minutes. You answer once; every future application can use these facts.</p>
        </div>
        <Button onClick={() => dispatch({ type: 'finishOnboarding' })}>Skip for now →</Button>
      </div>
      {loadError && (
        <ErrorBox message={loadError}>
          <Button size="sm" variant="primary" onClick={() => dispatch({ type: 'finishOnboarding' })}>Skip this step</Button>
        </ErrorBox>
      )}
      {!questions && !loadError && <TaskSteps steps={[{ label: 'Writing a few questions about your resume', status: 'running' }]} />}
      <div className="space-y-3">
        {questions?.map((q) => {
          const st = qs[q.id] ?? { status: 'open', answer: '' };
          return (
            <Card key={q.id} className={`p-4 ${st.status === 'saved' ? 'bg-found-soft' : st.status === 'skipped' ? 'opacity-60' : ''}`}>
              <div className="flex items-start justify-between gap-3">
                <label htmlFor={`a-${q.id}`} className="font-medium">{q.question}</label>
                {st.status === 'saved' && <span className="shrink-0 text-xs font-medium text-emerald-700">✓ Saved</span>}
                {st.status === 'skipped' && <span className="shrink-0 text-xs font-medium text-slate-500">Skipped</span>}
              </div>
              {(st.status === 'open' || st.status === 'saving' || st.status === 'skipped') && (
                <>
                  <textarea
                    id={`a-${q.id}`}
                    className="mt-2 h-16 w-full rounded-lg border border-ink p-2 text-sm"
                    value={st.answer}
                    placeholder="Type a short answer…"
                    disabled={st.status === 'saving'}
                    onChange={(e) => set(q.id, { answer: e.target.value, status: 'open' })}
                  />
                  {st.error && <p className="mt-1 text-xs font-bold">{st.error}</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" variant="primary" disabled={!st.answer.trim() || st.status === 'saving'} onClick={() => submit(q)}>
                      {st.status === 'saving' ? 'Saving…' : 'Save'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => set(q.id, { status: 'skipped' })}>Skip</Button>
                  </div>
                </>
              )}
              {st.status === 'review' && st.facts && (
                <div className="mt-3 rounded-xl border-2 border-ink bg-bank-soft p-3">
                  <p className="text-xs font-bold">Is this what you meant? It will be saved to your fact bank.</p>
                  {st.facts.map((f) => (
                    <div key={f.id} className="mt-2 text-sm">
                      <p className="font-medium">{f.title}</p>
                      <ul className="ml-4 list-disc text-xs text-slate-700">
                        {f.details.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant="primary" onClick={() => confirm(q)}>Yes, save it</Button>
                    <Button size="sm" variant="ghost" onClick={() => set(q.id, { status: 'open', facts: undefined })}>Change my answer</Button>
                  </div>
                </div>
              )}
            </Card>
          );
        })}
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">{savedCount} new {savedCount === 1 ? 'answer' : 'answers'} added to your bank</p>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => dispatch({ type: 'finishOnboarding' })}>I’ll add more later</Button>
          <Button variant="primary" onClick={() => dispatch({ type: 'finishOnboarding' })}>Continue to tailoring</Button>
        </div>
      </div>
    </div>
  );
}
