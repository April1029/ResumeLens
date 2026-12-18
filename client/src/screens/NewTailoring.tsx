import { useEffect, useState, type ReactNode } from 'react';
import { useStore } from '../state/store';
import { ApiError, analyzePosting, fetchPosting, userMessage, type AnalyzeStage } from '../lib/api';
import { TaskSteps, ErrorBox, type TaskStep } from '../components/TaskSteps';
import { advance } from '../lib/progress';
import { Button, Card } from '../components/ui';
import { Stepper } from '../components/Stepper';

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
 * with the resume, straight into the Tailor workspace. Requirements show up on the evidence map.
 */
export function NewTailoring() {
  const { state, dispatch } = useStore();
  const bases = state.versions.filter((v) => v.kind !== 'job');
  const defaultVersion = bases.find((v) => v.isDefault) ?? bases[0];
  // Kept in the store so going back to Check facts and returning doesn't lose it.
  const input = state.postingDraft;
  const setInput = (text: string) => dispatch({ type: 'setPostingDraft', text });
  const [base, setBase] = useState(defaultVersion?.id ?? '');
  const [live, setLive] = useState<{ link: string; text: string } | null>(null);

  const link = isLink(input) ? input.trim() : '';

  if (live) return <LiveTailoring link={live.link} pasted={live.text} baseVersionId={base} onBack={() => setLive(null)} />;

  // One box: a link or the job description both work.
  return (
    <Shell>
      <div className="mx-auto max-w-2xl">
        {state.firstRun && (
          <Stepper current={2} className="mb-8" onStep={(i) => (i === 0 ? dispatch({ type: 'backToUpload' }) : dispatch({ type: 'backToFacts' }))} />
        )}
        <h1 className="text-2xl font-semibold tracking-tight">New tailoring</h1>
        <p className="mt-1 text-slate-600">
          We’ll make a separate copy for this job. Your {bases.find((v) => v.id === base)?.name ?? 'Master'} resume stays unchanged.
        </p>
        <Card className="mt-6 space-y-4 p-6">
          <label className="block text-sm font-bold text-ink">
            Job posting
            <textarea
              className={`mt-2 w-full rounded-lg border-2 border-ink p-3 text-sm font-normal ${input && !isLink(input) ? 'h-48' : 'h-24'}`}
              placeholder="Paste a job link, or the job description"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
          </label>
          <p className="text-xs text-slate-500">Links from Greenhouse, Lever, Ashby, Workday and SmartRecruiters work best. LinkedIn and Indeed block reading, so paste the text instead.</p>

          {/* Only users with more than one version have a choice to make. */}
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

          <div className="flex items-center justify-between">
            {/* First run: back to Check facts. A later tailoring started from Profile: back to Profile. */}
            <Button onClick={() => dispatch(state.firstRun ? { type: 'backToFacts' } : { type: 'go', view: 'profile' })}>← Back</Button>
            <Button variant="primary" disabled={!input.trim()} onClick={() => setLive({ link, text: link ? '' : input })}>Continue</Button>
          </div>
        </Card>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10">{children}</div>;
}

type Phase = { kind: 'running' } | { kind: 'paste'; message: string } | { kind: 'error'; message: string };

const STEPS = ['Opening the posting', 'Pulling out requirements', 'Matching each one to your resume and fact bank', 'Checking every suggestion against your facts'];
const STAGE_INDEX: Record<AnalyzeStage, number> = { reading: 1, comparing: 2, checking: 3 };

/** fetch-posting (for links), then analyze-posting, which pulls out the requirements and compares them, with streamed stages. */
function LiveTailoring({ link, pasted, baseVersionId, onBack }: { link: string; pasted: string; baseVersionId: string; onBack: () => void }) {
  const { state, dispatch } = useStore();
  const base = state.versions.find((v) => v.id === baseVersionId) ?? state.versions[0];
  const [phase, setPhase] = useState<Phase>({ kind: 'running' });
  const [steps, setSteps] = useState<TaskStep[]>(advance(STEPS, link && !pasted ? 0 : 1));
  const [pasteText, setPasteText] = useState('');
  /** Posting text we already have: pasted up front, or pasted after a link couldn't be read. */
  const [given, setGiven] = useState(pasted);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (phase.kind !== 'running') return;
    const ctl = new AbortController();
    (async () => {
      let text = given;
      let company = '';
      let role = '';
      const done: Record<number, string> = {};
      try {
        if (!text) {
          setSteps(advance(STEPS, 0));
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
        setSteps(advance(STEPS, 1, done));
        const r = await analyzePosting(
          { postingText: text, company: company || undefined, role: role || undefined, facts: state.facts, doc: base.doc },
          { signal: ctl.signal, onProgress: (stage) => setSteps(advance(STEPS, STAGE_INDEX[stage], done)) },
        );
        setSteps(advance(STEPS, STEPS.length, done));
        dispatch({
          type: 'startSession',
          session: {
            company: r.company || company || 'Untitled company',
            role: r.role || role || 'Untitled role',
            link,
            postingText: text,
            baseVersionId: base.id,
            requirements: r.requirements,
            analysis: { suggestions: r.suggestions, gaps: r.gaps, trims: r.trims },
          },
        });
      } catch (e) {
        if (!ctl.signal.aborted) setPhase({ kind: 'error', message: userMessage(e) });
      }
    })();
    return () => ctl.abort();
    // state.facts and base are read once when the run starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase.kind, link, given, attempt]);

  if (phase.kind === 'paste')
    return (
      <Shell>
        <Card className="mx-auto max-w-2xl space-y-4 p-6">
          <h1 className="text-xl">Paste the job description</h1>
          <p className="text-sm text-slate-600">{phase.message}</p>
          <p className="text-xs text-slate-500">We’ll keep the link with this copy.</p>
          <textarea aria-label="Job description" className="h-56 w-full rounded-lg border border-ink p-3 text-sm" value={pasteText} onChange={(e) => setPasteText(e.target.value)} />
          <div className="flex justify-between gap-2">
            <Button variant="ghost" onClick={onBack}>Back</Button>
            <Button
              variant="primary"
              disabled={pasteText.trim().length < 50}
              onClick={() => {
                setGiven(pasteText);
                setSteps(advance(STEPS, 1));
                setPhase({ kind: 'running' });
              }}
            >
              Continue
            </Button>
          </div>
        </Card>
      </Shell>
    );

  return (
    <Shell>
      <Card className="mx-auto max-w-lg p-8">
        <h1 className="text-xl">Comparing your resume with the posting</h1>
        <p className="mb-5 mt-1 text-sm text-slate-500">Suggestions only use facts from your bank.</p>
        {phase.kind === 'error' ? (
          <ErrorBox message={phase.message}>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                setPhase({ kind: 'running' });
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </Button>
            <Button size="sm" onClick={onBack}>Back</Button>
          </ErrorBox>
        ) : (
          <TaskSteps steps={steps} />
        )}
      </Card>
    </Shell>
  );
}
