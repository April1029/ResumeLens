import { useState } from 'react';
import { useStore } from '../../state/store';
import type { Decision, ResumeDoc, Suggestion } from '../../types';
import { Button, Card } from '../../components/ui';
import { ResumePaper } from '../../components/ResumePaper';
import { ExportButtons } from '../../components/ExportMenu';
import { finalText, isAccepted, originalMarks } from '../../lib/resume';

interface Props {
  suggestions: Suggestion[];
  decisions: Record<string, Decision>;
  tailored: ResumeDoc;
  company: string;
  role: string;
  link: string;
  baseName: string;
}

/** The resume entry a suggestion changes, for the "What changed" list (e.g. "ClubHub"). */
function entryTitle(doc: ResumeDoc | undefined, s: Suggestion): string {
  if (s.op.kind === 'swap' || s.op.kind === 'entry') return s.op.entryTitle;
  if (!doc) return '';
  for (const sec of doc.sections)
    for (const e of sec.entries) {
      if (s.op.kind === 'add' && e.id === s.op.entryId) return e.title || sec.title;
      const op = s.op;
      if (op.kind === 'replace' && e.bullets.some((b) => b.id === op.bulletId)) return e.title || sec.title;
    }
  return '';
}

export function Summary({ suggestions, decisions, tailored, company, role, baseName }: Props) {
  const { state, dispatch } = useStore();
  const [name, setName] = useState(`${company} copy`);
  const [compare, setCompare] = useState(false);
  const accepted = suggestions.filter((s) => isAccepted(decisions[s.id]));
  const skipped = suggestions.filter((s) => decisions[s.id]?.status === 'skipped');
  const pending = suggestions.filter((s) => !decisions[s.id] || decisions[s.id].status === 'pending');
  const edited = accepted.filter((s) => decisions[s.id].status === 'edited').length;
  const hiddenIds = state.session?.hidden ?? [];
  const baseDoc = state.versions.find((v) => v.id === state.session?.baseVersionId)?.doc;
  const copyName = name.trim() || `${company} copy`;

  const save = () =>
    dispatch({
      type: 'saveVersion',
      version: { id: `v-${Date.now()}`, name: copyName, kind: 'job', doc: tailored, note: role, savedAt: new Date().toISOString(), changes: accepted.length },
    });

  if (compare && baseDoc)
    return (
      <div className="mx-auto max-w-7xl px-4 py-8">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Button size="sm" variant="ghost" onClick={() => setCompare(false)}>← Back to summary</Button>
          <h1 className="text-2xl font-semibold tracking-tight">{baseName} and your edited copy, side by side</h1>
        </div>
        <p className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
          <span><span className="mr-1 inline-block h-3 w-3 border-l-[3px] border-slate-400 bg-slate-100 align-middle" /> Grey: replaced, swapped out or hidden</span>
          <span><span className="mr-1 inline-block h-3 w-3 border-l-[3px] border-found-strong bg-found-soft align-middle" /> Green: new or reworded</span>
          <span>Hover a green line to see what it said before.</span>
        </p>
        <div className="grid gap-6 md:grid-cols-2">
          <section aria-label="Original resume">
            <h2 className="mb-2 text-sm font-bold">{baseName} (unchanged)</h2>
            <ResumePaper doc={baseDoc} marks={originalMarks(suggestions, decisions, hiddenIds)} />
          </section>
          <section aria-label="Edited resume">
            <h2 className="mb-2 text-sm font-bold">{copyName} (edited)</h2>
            <ResumePaper doc={tailored} showPageBreak plainTags />
          </section>
        </div>
      </div>
    );

  return (
    <div className="mx-auto grid max-w-7xl gap-8 px-4 py-8 lg:grid-cols-[minmax(0,420px)_1fr]">
      <div className="space-y-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Review summary</h1>
          <p className="mt-1 text-slate-600">
            {company}, {role}
          </p>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-600">
            <span aria-hidden>🔒</span> Your {baseName} resume is unchanged.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          {(
            [
              ['Accepted', accepted.length - edited],
              ['Edited', edited],
              ['Skipped', skipped.length],
            ] as const
          ).map(([label, n]) => (
            <Card key={label} className="p-3">
              <div className="font-display text-3xl">{n}</div>
              <div className="text-sm font-bold">{label}</div>
            </Card>
          ))}
        </div>

        {pending.length > 0 && (
          <div className="rounded-xl border-2 border-ink bg-accent-soft p-3 text-sm font-medium">
            {pending.length} suggestion{pending.length > 1 ? 's are' : ' is'} still undecided and won’t be applied.{' '}
            <button className="font-bold underline" onClick={() => dispatch({ type: 'setPhase', phase: 'review' })}>Back to review</button>
          </div>
        )}

        <Card className="p-4">
          <div className="flex items-baseline justify-between border-b border-slate-300 pb-3">
            <h2 className="text-lg font-semibold">What changed</h2>
            <span className="text-sm text-slate-600">
              {accepted.length} line{accepted.length === 1 ? '' : 's'}
            </span>
          </div>
          {accepted.length === 0 ? (
            <p className="pt-3 text-sm text-slate-500">No changes accepted.</p>
          ) : (
            <ul className="divide-y divide-slate-300">
              {accepted.map((s) => {
                const where = entryTitle(baseDoc, s);
                return (
                  <li key={s.id} className="py-3 text-sm">
                    <p className="mb-1.5 text-slate-600">
                      <strong className="text-ink">{s.id}</strong>
                      {where && <> · {where}</>}
                    </p>
                    {s.op.kind === 'replace' && <p className="mb-1.5 text-slate-500 line-through">{s.current}</p>}
                    <p className="rounded-lg bg-found-soft px-3 py-2 text-ink">{finalText(s, decisions[s.id])}</p>
                  </li>
                );
              })}
            </ul>
          )}
          {hiddenIds.length > 0 && (
            <p className="mt-2 text-xs text-slate-500">
              {hiddenIds.length} line{hiddenIds.length === 1 ? '' : 's'} hidden from this copy to make room. Your {baseName} keeps them.
            </p>
          )}
        </Card>

        <Card className="space-y-3 p-4">
          <label className="block text-lg font-semibold">
            Name this copy
            <input className="mt-2 w-full rounded-lg border-2 border-ink px-3 py-2.5 text-base font-normal" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <ExportButtons doc={tailored} name={copyName} />
          <Button variant="primary" className="w-full" onClick={save}>Save to Profile</Button>
          <div className="pt-1 text-center">
            <button className="text-sm font-bold underline decoration-2 underline-offset-2 hover:text-accent-strong" onClick={() => dispatch({ type: 'setPhase', phase: 'review' })}>
              Back to review
            </button>
          </div>
        </Card>
      </div>

      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            Your edited copy
            <span className="rounded-full border-2 border-found-strong px-2.5 py-0.5 text-sm font-bold text-found-strong">
              {accepted.length} change{accepted.length === 1 ? '' : 's'} applied
            </span>
          </h2>
          {baseDoc && <Button onClick={() => setCompare(true)}>Compare with {baseName}</Button>}
        </div>
        <ResumePaper doc={tailored} showPageBreak plainTags />
      </div>
    </div>
  );
}
