import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useStore } from '../state/store';
import { ApiError, analyzePosting, extractRequirements, fetchPosting, userMessage, type AnalyzeStage } from '../lib/api';
import { TaskSteps, ErrorBox, type TaskStep } from '../components/TaskSteps';
import { advance } from '../lib/progress';
import { POSTING, REQUIREMENTS } from '../data/demo';
import { analyzeLog } from '../data/logs';
import { LiveLog, type LogStep } from '../components/LiveLog';
import { Button, Card } from '../components/ui';
import type { PostingRequirement, Requirement } from '../types';

const hostOf = (s: string) => {
  try {
    return new URL(s.trim()).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
};
const isLink = (s: string) => /^https?:\/\/\S+$/.test(s.trim());

/**
 * New tailoring: paste a link or the job description, then one log reads the posting and compares it
 * with the resume, straight into the Tailor workspace. Requirements show up on the evidence map, so
 * there's no separate "check what we found" step.
 */
export function NewTailoring() {
  const { state, dispatch } = useStore();
  const bases = state.versions.filter((v) => v.kind !== 'job');
  const defaultVersion = bases.find((v) => v.isDefault) ?? bases[0];
  const [input, setInput] = useState('');
  const [base, setBase] = useState(defaultVersion?.id ?? '');
  const [running, setRunning] = useState(false);
  const [live, setLive] = useState<{ link: string; text: string } | null>(null);

  const link = isLink(input) ? input.trim() : '';
  const host = link ? hostOf(link) : null;
  const reqs = REQUIREMENTS;

  const steps: LogStep[] = useMemo(() => {
    const read: LogStep[] = link
      ? [
          { label: `Opening ${host}`, done: `Read the posting from ${host}`, ms: 1000 },
          { label: 'Finding company and role', done: `${POSTING.company} · ${POSTING.role}`, ms: 700 },
        ]
      : [{ label: 'Finding the posting in what you pasted', done: `Found ${POSTING.company} · ${POSTING.role}`, ms: 900 }];
    return [...read, extractStep(reqs), ...analyzeLog(state.facts, reqs)];
  }, [link, host, reqs, state.facts]);

  if (live) return <LiveTailoring link={live.link} pasted={live.text} baseVersionId={base} onBack={() => setLive(null)} />;

  // The scripted walkthrough runs only for the sample resume with the sample posting, so usability tests stay identical.
  const scripted = state.mode === 'demo' && !link && input.trim() === POSTING.text.trim();
  const start = () => (scripted ? setRunning(true) : setLive({ link, text: link ? '' : input }));

  if (running)
    return (
      <Shell>
        <Card className="mx-auto max-w-lg p-8">
          <h1 className="text-xl">Comparing your resume with the posting</h1>
          <p className="mb-5 mt-1 text-sm text-slate-500">Suggestions only use facts from your bank.</p>
          <LiveLog
            steps={steps}
            onDone={() =>
              dispatch({
                type: 'startSession',
                session: {
                  company: POSTING.company,
                  role: POSTING.role,
                  link,
                  postingText: link ? POSTING.text : input,
                  baseVersionId: base,
                  requirements: reqs,
                },
              })
            }
          />
        </Card>
      </Shell>
    );

  // One box: a link or the job description both work.
  return (
    <Shell>
      <div className="mx-auto max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight">New tailoring</h1>
        <p className="mt-1 text-slate-600">
          We’ll make a separate copy for this job. Your {bases.find((v) => v.id === base)?.name ?? 'Master'} resume stays unchanged.
        </p>
        <Card className="mt-6 space-y-4 p-6">
          <label className="block text-sm font-medium text-slate-700">
            Job posting
            <textarea
              className={`mt-1 w-full rounded-lg border border-ink p-3 text-sm font-normal ${isLink(input) || !input ? 'h-12 resize-none' : 'h-48'}`}
              placeholder="Paste a job link, or the job description"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <span className="mt-1 block text-xs font-normal text-slate-500">Either works. Pasted text can include menus and footers; we’ll find the requirements.</span>
          </label>

          {/* Only returning users with more than one version have a choice to make. */}
          {bases.length > 1 && (
            <label className="block text-sm font-medium text-slate-700">
              Start from
              <select className="mt-1 w-full rounded-lg border border-ink bg-paper px-3 py-2 text-sm font-normal" value={base} onChange={(e) => setBase(e.target.value)}>
                {bases.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                    {v.isDefault ? ' (default)' : ''}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button size="sm" variant="ghost" className="bg-blue-soft" onClick={() => setInput(POSTING.text)}>Demo: use sample posting</Button>
            <Button variant="primary" disabled={!input.trim()} onClick={start}>Continue</Button>
          </div>
          <p className="text-xs text-slate-400">Links from Greenhouse, Lever, Ashby, Workday and SmartRecruiters work best. LinkedIn and Indeed block reading, so paste the text instead.</p>
        </Card>
      </div>
    </Shell>
  );
}

function extractStep(reqs: Requirement[]): LogStep {
  const required = reqs.filter((r) => r.type === 'required').length;
  return {
    label: 'Pulling out requirements',
    done: `Found ${required} required and ${reqs.length - required} nice-to-have`,
    ms: 1600,
    items: reqs.map((r) => (
      <>
        {r.short} <span className="text-slate-400">· {r.type === 'required' ? 'required' : 'nice-to-have'}</span>
      </>
    )),
  };
}

function Shell({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10">{children}</div>;
}

type Phase =
  | { kind: 'reading' }
  | { kind: 'paste'; message: string }
  | { kind: 'confirm'; text: string; company: string; role: string; reqs: PostingRequirement[] }
  | { kind: 'analyzing'; text: string; company: string; role: string; reqs: PostingRequirement[] }
  | { kind: 'error'; message: string; retry: () => void };

const READ_STEPS = ['Opening the posting', 'Pulling out requirements'];
const ANALYZE_STEPS = ['Reading the requirements', 'Matching each one to your resume and fact bank', 'Checking every suggestion against your facts'];
const STAGE_INDEX: Record<AnalyzeStage, number> = { reading: 0, comparing: 1, checking: 2 };
const MAX_REQS = 12;

/** Live: fetch-posting (for links) -> extract-requirements -> the user confirms the list -> analyze-posting (streamed). */
function LiveTailoring({ link, pasted, baseVersionId, onBack }: { link: string; pasted: string; baseVersionId: string; onBack: () => void }) {
  const { state, dispatch } = useStore();
  const base = state.versions.find((v) => v.id === baseVersionId) ?? state.versions[0];
  const [phase, setPhase] = useState<Phase>({ kind: 'reading' });
  const [steps, setSteps] = useState<TaskStep[]>(advance(READ_STEPS, link ? 0 : 1));
  const [pasteText, setPasteText] = useState('');
  /** Posting text we already have: pasted up front, or pasted after a link couldn't be read. */
  const [given, setGiven] = useState(pasted);

  // Read: link -> text, then text -> requirements.
  useEffect(() => {
    if (phase.kind !== 'reading') return;
    const ctl = new AbortController();
    (async () => {
      let text = given;
      let company = '';
      let role = '';
      const done: Record<number, string> = {};
      try {
        if (!text) {
          setSteps(advance(READ_STEPS, 0));
          try {
            const p = await fetchPosting({ url: link }, { signal: ctl.signal });
            text = p.text;
            company = p.company ?? '';
            role = p.role ?? '';
            done[0] = `Read the posting from ${hostOf(link) ?? 'the link'}`;
          } catch (e) {
            if (ctl.signal.aborted) return;
            if (e instanceof ApiError && (e.code === 'posting_blocked' || e.code === 'posting_unreadable' || e.code === 'not_found'))
              return setPhase({ kind: 'paste', message: userMessage(e) });
            throw e;
          }
        }
        setSteps(advance(READ_STEPS, 1, done));
        const r = await extractRequirements({ postingText: text, company: company || undefined, role: role || undefined }, { signal: ctl.signal });
        setPhase({ kind: 'confirm', text, company: r.company || company, role: r.role || role, reqs: r.requirements });
      } catch (e) {
        if (!ctl.signal.aborted) setPhase({ kind: 'error', message: userMessage(e), retry: () => setPhase({ kind: 'reading' }) });
      }
    })();
    return () => ctl.abort();
  }, [phase.kind, link, given]);

  // Analyze the confirmed list.
  const analyzing = phase.kind === 'analyzing' ? phase : null;
  useEffect(() => {
    if (!analyzing) return;
    const ctl = new AbortController();
    setSteps(advance(ANALYZE_STEPS, 0));
    analyzePosting(
      { postingText: analyzing.text, company: analyzing.company || undefined, role: analyzing.role || undefined, facts: state.facts, doc: base.doc, requirements: analyzing.reqs },
      { signal: ctl.signal, onProgress: (stage) => setSteps(advance(ANALYZE_STEPS, STAGE_INDEX[stage])) },
    )
      .then((r) => {
        setSteps(advance(ANALYZE_STEPS, ANALYZE_STEPS.length));
        dispatch({
          type: 'startSession',
          session: {
            company: analyzing.company || r.company || 'Untitled company',
            role: analyzing.role || r.role || 'Untitled role',
            link,
            postingText: analyzing.text,
            baseVersionId: base.id,
            requirements: r.requirements,
            analysis: { suggestions: r.suggestions, gaps: r.gaps, trims: r.trims },
          },
        });
      })
      .catch((e) => !ctl.signal.aborted && setPhase({ kind: 'error', message: userMessage(e), retry: () => setPhase(analyzing) }));
    return () => ctl.abort();
    // state.facts and base are read once when analysis starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analyzing]);

  if (phase.kind === 'paste')
    return (
      <Shell>
        <Card className="mx-auto max-w-2xl space-y-4 p-6">
          <h1 className="text-xl">Paste the job description</h1>
          <p className="text-sm text-slate-600">{phase.message}</p>
          <p className="text-xs text-slate-500">We’ll keep the link with this application.</p>
          <textarea aria-label="Job description" className="h-56 w-full rounded-lg border border-ink p-3 text-sm" value={pasteText} onChange={(e) => setPasteText(e.target.value)} />
          <div className="flex justify-between gap-2">
            <Button variant="ghost" onClick={onBack}>Back</Button>
            <Button
              variant="primary"
              disabled={pasteText.trim().length < 50}
              onClick={() => {
                setGiven(pasteText);
                setSteps(advance(READ_STEPS, 1));
                setPhase({ kind: 'reading' });
              }}
            >
              Continue
            </Button>
          </div>
        </Card>
      </Shell>
    );

  if (phase.kind === 'confirm') return <ConfirmRequirements phase={phase} onBack={onBack} onConfirm={(p) => setPhase({ kind: 'analyzing', ...p })} />;

  return (
    <Shell>
      <Card className="mx-auto max-w-lg p-8">
        <h1 className="text-xl">{phase.kind === 'analyzing' ? 'Comparing your resume with the posting' : 'Reading the posting'}</h1>
        <p className="mb-5 mt-1 text-sm text-slate-500">Suggestions only use facts from your bank.</p>
        {phase.kind === 'error' ? (
          <ErrorBox message={phase.message}>
            <Button size="sm" variant="primary" onClick={phase.retry}>Try again</Button>
            <Button size="sm" onClick={onBack}>Back</Button>
          </ErrorBox>
        ) : (
          <TaskSteps steps={steps} />
        )}
      </Card>
    </Shell>
  );
}

type Draft = { text: string; company: string; role: string; reqs: PostingRequirement[] };

/** "Check what we found": the user fixes the requirement list before anything is compared. */
function ConfirmRequirements({ phase, onBack, onConfirm }: { phase: Draft; onBack: () => void; onConfirm: (d: Draft) => void }) {
  const [company, setCompany] = useState(phase.company);
  const [role, setRole] = useState(phase.role);
  const [reqs, setReqs] = useState(phase.reqs);
  const [adding, setAdding] = useState('');

  const update = (id: string, patch: Partial<PostingRequirement>) => setReqs((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const add = () => {
    const text = adding.trim();
    if (!text || reqs.length >= MAX_REQS) return;
    const n = Math.max(0, ...reqs.map((r) => Number(r.id.replace(/\D/g, '')) || 0)) + 1;
    setReqs((rs) => [...rs, { id: `R${n}`, text, short: text.split(/\s+/).slice(0, 3).join(' '), type: 'required' }]);
    setAdding('');
  };
  const required = reqs.filter((r) => r.type === 'required').length;

  return (
    <Shell>
      <div className="mx-auto max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight">Check what we found</h1>
        <p className="mt-1 text-slate-600">We’ll compare your resume with exactly this list. Remove anything that doesn’t matter, and add anything we missed.</p>
        <Card className="mt-6 space-y-4 p-6">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium text-slate-700">
              Company
              <input className="mt-1 w-full rounded-lg border border-ink px-3 py-2 text-sm font-normal" value={company} onChange={(e) => setCompany(e.target.value)} />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              Role
              <input className="mt-1 w-full rounded-lg border border-ink px-3 py-2 text-sm font-normal" value={role} onChange={(e) => setRole(e.target.value)} />
            </label>
          </div>
          <div>
            <h2 className="text-sm font-bold">
              Requirements <span className="font-normal text-slate-500">· {required} required, {reqs.length - required} nice-to-have</span>
            </h2>
            <ul className="mt-2 space-y-2">
              {reqs.map((r) => (
                <li key={r.id} className="flex items-start gap-2 rounded-lg border border-ink p-2">
                  <div className="min-w-0 flex-1">
                    <input aria-label={`Short name for ${r.text}`} className="w-full bg-transparent text-sm font-bold" value={r.short} onChange={(e) => update(r.id, { short: e.target.value })} />
                    <p className="text-xs text-slate-600">{r.text}</p>
                  </div>
                  <select
                    aria-label={`Type of ${r.short}`}
                    className="rounded-md border border-ink bg-paper px-1.5 py-1 text-xs"
                    value={r.type}
                    onChange={(e) => update(r.id, { type: e.target.value as PostingRequirement['type'] })}
                  >
                    <option value="required">Required</option>
                    <option value="nice">Nice-to-have</option>
                  </select>
                  <Button size="sm" variant="ghost" aria-label={`Remove ${r.short}`} onClick={() => setReqs((rs) => rs.filter((x) => x.id !== r.id))}>
                    ✕
                  </Button>
                </li>
              ))}
            </ul>
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                add();
              }}
            >
              <input
                aria-label="Add a requirement"
                className="flex-1 rounded-lg border border-ink px-3 py-2 text-sm"
                placeholder={reqs.length >= MAX_REQS ? `Up to ${MAX_REQS} requirements` : 'Add a requirement we missed…'}
                disabled={reqs.length >= MAX_REQS}
                value={adding}
                onChange={(e) => setAdding(e.target.value)}
              />
              <Button type="submit" disabled={!adding.trim() || reqs.length >= MAX_REQS}>Add</Button>
            </form>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink pt-4">
            <Button variant="ghost" onClick={onBack}>Back</Button>
            <Button variant="primary" disabled={reqs.length === 0} onClick={() => onConfirm({ text: phase.text, company, role, reqs: reqs.map((r) => ({ ...r, short: r.short.trim() || r.text.slice(0, 30) })) })}>
              Compare with my resume
            </Button>
          </div>
        </Card>
      </div>
    </Shell>
  );
}
