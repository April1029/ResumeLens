import { useState } from 'react';
import { useStore } from '../../state/store';
import type { Decision, ResumeDoc, Suggestion } from '../../types';
import { Button, Card, Chip } from '../../components/ui';
import { ResumePaper } from '../../components/ResumePaper';
import { docToText, factIdsInDoc, finalText, hasPlaceholder, isAccepted, originalMarks } from '../../lib/resume';

interface Props {
  suggestions: Suggestion[];
  decisions: Record<string, Decision>;
  tailored: ResumeDoc;
  company: string;
  role: string;
  link: string;
  baseName: string;
}

export function Summary({ suggestions, decisions, tailored, company, role, link, baseName }: Props) {
  const { state, dispatch } = useStore();
  const taken = (value: string) => state.versions.some(v => v.name.trim().toLowerCase() === value.trim().toLowerCase());
  const [name, setName] = useState(() => {
    const base = `${company} copy`;
    let candidate = base;
    for (let i = 2; taken(candidate); i++) candidate = `${base} ${i}`;
    return candidate;
  });
  const nameError = !name.trim() ? 'Enter a name for this copy.' : taken(name)
    ? 'This name is in use. Add a role or date to distinguish this copy.' : '';
  const [compare, setCompare] = useState(false);
  const accepted = suggestions.filter((s) => isAccepted(decisions[s.id]));
  const skipped = suggestions.filter((s) => decisions[s.id]?.status === 'skipped');
  const pending = suggestions.filter((s) => !decisions[s.id] || decisions[s.id].status === 'pending');
  const edited = accepted.filter((s) => decisions[s.id].status === 'edited').length;
  const hiddenIds = state.session?.hidden ?? [];
  const hiddenCount = hiddenIds.length;

  // Show the payoff of the fact bank: facts this copy drew on, and how many you'd otherwise have to re-explain.
  const baseDoc = state.versions.find((v) => v.id === state.session?.baseVersionId)?.doc;
  const onBase = baseDoc ? factIdsInDoc(baseDoc) : new Set<string>();
  const cited = [...new Set(accepted.flatMap((s) => s.sources))];
  const citedFacts = state.facts.filter((f) => cited.includes(f.id));
  const addedByYou = citedFacts.filter((f) => f.origin === 'user').length;
  const offResume = citedFacts.filter((f) => f.origin === 'resume' && !onBase.has(f.id)).length;
  const savedNow = accepted.filter((s) => decisions[s.id].savedFact).length + (state.session?.extraSuggestions.length ?? 0);
  const quickAccepts = accepted.filter((s) => s.kind === 'wording' && !s.flag && decisions[s.id].status === 'accepted').length;

  // Every accepted line that claims more than the resume used to say. You'll answer for these in an interview.
  const explain = accepted.flatMap((s) => {
    const d = decisions[s.id];
    const line = finalText(s, d);
    const facts = s.sources.join(', ');
    if (s.flag && !d.usedSafer)
      return [{ id: s.id, line, why: `You kept this even though ${s.flag.message.charAt(0).toLowerCase()}${s.flag.message.slice(1)}`, kept: true }];
    if (d.savedFact) return [{ id: s.id, line, why: `You added this detail and saved it to your fact bank as ${d.savedFact}.`, kept: false }];
    if (hasPlaceholder(s.suggested) && d.status === 'edited')
      return [{ id: s.id, line, why: 'You filled in this detail yourself. Know where the number comes from.', kept: false }];
    if (d.status === 'edited') return [{ id: s.id, line, why: 'You wrote this version. Be ready to walk through it.', kept: false }];
    if (s.kind !== 'detail') return [];
    if (d.usedSafer) return [{ id: s.id, line, why: `Safer wording, based on ${facts}.`, kept: false }];
    if (d.confirmed && s.claimCheck) return [{ id: s.id, line, why: `You confirmed: ${s.claimCheck}`, kept: false }];
    return [{ id: s.id, line, why: `Based on ${facts}.`, kept: false }];
  });

  const text = docToText(tailored);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      dispatch({ type: 'toast', text: 'Resume text copied' });
    } catch {
      dispatch({ type: 'toast', text: 'Clipboard blocked. Use Download .txt instead.' });
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(name.trim() || 'Resume').replace(/\s+/g, '-')}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const save = (applied: boolean) => {
    if (nameError) return;
    const id = `v-${Date.now()}`;
    const versionName = name.trim();
    dispatch({
      type: 'saveVersion',
      version: { id, name: versionName, kind: 'job', doc: tailored, note: `${role} · from ${baseName}` },
      application: applied
        ? { id: `app-${Date.now()}`, company, role, link, date: new Date().toISOString().slice(0, 10), versionName, status: 'applied' }
        : undefined,
    });
    dispatch({ type: 'toast', text: applied ? `Saved “${versionName}” and logged your application` : `Saved “${versionName}” to your resumes` });
  };

  if (compare && baseDoc)
    return (
      <div className="mx-auto max-w-7xl px-4 py-8">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Button size="sm" variant="ghost" onClick={() => setCompare(false)}>← Back to summary</Button>
          <h1 className="text-2xl font-semibold tracking-tight">Original and edited, side by side</h1>
        </div>
        <p className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
          <span><span className="mr-1 inline-block h-3 w-3 border-l-[3px] border-slate-400 bg-slate-100 align-middle" /> Grey: replaced, swapped out or hidden</span>
          <span><span className="mr-1 inline-block h-3 w-3 border-l-[3px] border-found-strong bg-found-soft align-middle" /> Green: new or reworded</span>
          <span>Hover a green line to see what it said before.</span>
        </p>
        <div className="grid gap-6 md:grid-cols-2">
          <section aria-label="Original resume">
            <h2 className="mb-2 text-sm font-bold">{baseName} (original, unchanged)</h2>
            <ResumePaper doc={baseDoc} marks={originalMarks(suggestions, decisions, hiddenIds)} />
          </section>
          <section aria-label="Edited resume">
            <h2 className="mb-2 text-sm font-bold">{name.trim()} (edited)</h2>
            <ResumePaper doc={tailored} showPageBreak />
          </section>
        </div>
      </div>
    );

  return (
    <div className="mx-auto grid max-w-6xl gap-6 px-4 py-8 lg:grid-cols-[1fr_minmax(0,680px)]">
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Review summary</h1>
          <p className="mt-1 text-slate-600">
            {company} · {role}. Your {baseName} resume is unchanged.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            ['Accepted', accepted.length - edited, 'bg-found'],
            ['Edited', edited, 'bg-blue'],
            ['Skipped', skipped.length, 'bg-paper'],
          ].map(([label, n, cls]) => (
            <Card key={label as string} className={`p-3 ${cls}`}>
              <div className="font-display text-3xl">{n}</div>
              <div className="text-xs font-bold uppercase tracking-wide">{label}</div>
            </Card>
          ))}
        </div>

        {citedFacts.length > 0 && (
          <Card className="p-3 text-sm">
            <span className="font-bold">♻ Reused from your fact bank:</span> {citedFacts.length} fact{citedFacts.length === 1 ? '' : 's'}
            {addedByYou > 0 && <>, including {addedByYou} detail{addedByYou === 1 ? '' : 's'} you added once and didn’t have to explain again</>}
            {offResume > 0 && <> and {offResume} that weren’t on your resume</>}.
            {savedNow > 0 && <> {savedNow} new fact{savedNow === 1 ? '' : 's'} saved, ready for your next application.</>}
            {quickAccepts > 0 && <span className="text-slate-600"> {quickAccepts} wording-only change{quickAccepts === 1 ? '' : 's'} needed no extra check.</span>}
          </Card>
        )}

        {pending.length > 0 && (
          <div className="rounded-xl border-2 border-ink bg-accent-soft p-3 text-sm font-medium">
            {pending.length} suggestion{pending.length > 1 ? 's are' : ' is'} still undecided and won’t be applied.{' '}
            <button className="font-medium underline" onClick={() => dispatch({ type: 'setPhase', phase: 'review' })}>Back to review</button>
          </div>
        )}

        <Card className="border-accent-strong p-4">
          <h2 className="font-display text-base">Be ready to explain</h2>
          <p className="mb-2.5 mt-0.5 text-xs text-slate-600">Interviewers may ask about these lines. You’re the one answering for them.</p>
          {explain.length === 0 ? (
            <p className="text-sm text-slate-600">Nothing new to prepare: every change you accepted is wording only.</p>
          ) : (
            <ul className="space-y-2.5">
              {explain.map((x) => (
                <li key={x.id} className={`text-sm ${x.kept ? 'rounded-lg border-4 border-flag bg-flag-soft p-2' : 'border-l-4 border-accent pl-2.5'}`}>
                  <p className="font-serif">“{x.line}”</p>
                  <p className="text-xs text-slate-600">
                    {x.kept ? '⚑ ' : ''}
                    {x.why}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="mb-2 text-sm font-semibold">What changed</h2>
          {accepted.length === 0 ? (
            <p className="text-sm text-slate-500">No changes accepted.</p>
          ) : (
            <ul className="space-y-3">
              {accepted.map((s) => (
                <li key={s.id} className="text-sm">
                  <div className="mb-0.5 flex items-center gap-2">
                    <Chip>{s.id}</Chip>
                    <span className="text-xs text-slate-500">from {s.sources.join(', ')}</span>
                    {decisions[s.id].usedSafer && <span className="text-xs font-bold">· safer wording</span>}
                  </div>
                  <p className="text-slate-500 line-through decoration-slate-300">{s.current}</p>
                  <p className="font-medium text-slate-900">{finalText(s, decisions[s.id])}</p>
                </li>
              ))}
            </ul>
          )}
          {skipped.length > 0 && <p className="mt-3 text-xs text-slate-500">Skipped: {skipped.map((s) => s.id).join(', ')}</p>}
          {hiddenCount > 0 && <p className="mt-1 text-xs text-slate-500">{hiddenCount} line{hiddenCount === 1 ? '' : 's'} hidden from this copy to make room. Your master keeps them.</p>}
        </Card>


        {state.learning.length > 0 && (
          <Card className="p-4">
            <h2 className="mb-1 text-sm font-semibold">On your learning list</h2>
            <ul className="list-disc pl-5 text-sm text-slate-700">
              {state.learning.map((l) => (
                <li key={l.id}>{l.plan}</li>
              ))}
            </ul>
          </Card>
        )}

        <Card className="space-y-3 p-4">
          <label className="block text-sm font-medium">
            Name this copy
            <input className="mt-1 w-full rounded-lg border border-ink px-3 py-2 text-sm font-normal" aria-invalid={!!nameError} aria-describedby="name-error" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <p id="name-error" role="status" className="text-sm font-bold text-flag">{nameError}</p>
          <p className="bg-blue-soft p-3 text-sm">Saving keeps this copy until refresh or reset. Download the text first to keep it. Marking it applied only updates the demo log.</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!!nameError} variant="primary" onClick={() => save(true)}>Save & mark as applied</Button>
            <Button disabled={!!nameError} onClick={() => save(false)}>Save copy only</Button>
          </div>
          <div className="flex flex-wrap gap-2 border-t border-ink pt-3">
            <Button size="sm" variant="ghost" onClick={copy}>Copy text</Button>
            <Button size="sm" variant="ghost" onClick={download}>Download .txt</Button>
            <Button size="sm" variant="ghost" onClick={() => dispatch({ type: 'setPhase', phase: 'review' })}>← Back to review</Button>
          </div>
        </Card>
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold">Your edited copy</h2>
          {baseDoc && (
            <Button size="sm" onClick={() => setCompare(true)}>
              Compare with {baseName} ⇆
            </Button>
          )}
        </div>
        <ResumePaper doc={tailored} showPageBreak />
      </div>
    </div>
  );
}
