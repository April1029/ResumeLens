import { useMemo, useState, type ReactNode } from 'react';
import { useStore } from '../state/store';
import { POSTING, REQUIREMENTS } from '../data/demo';
import { analyzeLog } from '../data/logs';
import { LiveLog, type LogStep } from '../components/LiveLog';
import { Button, Card } from '../components/ui';
import type { Requirement } from '../types';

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
            <Button variant="primary" disabled={!input.trim()} onClick={() => setRunning(true)}>Continue</Button>
          </div>
          <p className="text-xs text-slate-400">Prototype: any link or text reads as the Lumen Labs sample.</p>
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
