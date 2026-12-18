import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../../state/store';
import type { Bullet, Decision, EvidenceState, Requirement, ResumeDoc, Suggestion, Trim } from '../../types';
import { gapBullets, userMessage } from '../../lib/api';
import { applyDecisions, availableSuggestions, hasPlaceholder, originalMarks, reqState } from '../../lib/resume';
import { LINE_H, PAGE_LIMIT, ResumePaper } from '../../components/ResumePaper';
import { Button, Chip, EVIDENCE, EvidenceSwatch, Modal } from '../../components/ui';
import { SuggestionCard } from './SuggestionCard';
import { Summary } from './Summary';
import { NewTailoring } from '../NewTailoring';

const NO_REQS: Requirement[] = [];
const NO_ANALYSIS: NonNullable<import('../../types').Session['analysis']> = { suggestions: [], gaps: [], trims: [] };

type Group = 'decide' | 'explore' | 'covered';
type PaperView = 'marked' | 'clean' | 'original';
const PAPER_VIEWS: [PaperView, string][] = [
  ['marked', 'Changes marked'],
  ['clean', 'Edited'],
  ['original', 'Original'],
];
const GROUP_LABEL: Record<Group, string> = { decide: 'Review suggestions', explore: 'Explore gaps', covered: 'Already covered' };
/** One line under each section header, so the order of work is clear before anything is opened. */
const GROUP_NOTE: Record<Group, string> = {
  decide: 'Accept, edit or skip each suggested change.',
  explore: 'Optional. Tell us about real experience and we’ll write the bullet points.',
  covered: 'Your resume already shows these. Nothing to do.',
};

function targetOf(s: Suggestion, applied: boolean): string {
  if (s.op.kind === 'replace') return s.op.bulletId;
  if (s.op.kind === 'add') return applied ? `${s.id}-add` : s.op.entryId;
  if (s.op.kind === 'entry') return applied ? `${s.id}-b` : '';
  return applied ? `${s.id}-entry` : s.op.removeEntryId;
}

/** Where a gap bullet point goes, e.g. "Projects · ClubHub" or, for a new entry, "Projects · Warehouse Management System". */
function addsTo(s: Suggestion, doc: ResumeDoc): string {
  const op = s.op;
  for (const sec of doc.sections) {
    if (op.kind === 'entry' && sec.id === op.sectionId) return `${sec.title} · ${op.entryTitle} (new)`;
    const e = op.kind === 'add' ? sec.entries.find((x) => x.id === op.entryId) : undefined;
    if (e) return e.title ? `${sec.title} · ${e.title}` : sec.title;
  }
  return op.kind === 'entry' ? op.entryTitle : 'your resume';
}

/** A suggestion lives under its first requirement; any others are shown as "also covers". */
const primaryOf = (s: Suggestion) => s.reqIds[0];

export function Tailor() {
  const { state } = useStore();
  if (!state.session) return <NewTailoring />;
  return <Workspace />;
}

function Workspace() {
  const { state, dispatch } = useStore();
  const session = state.session!;
  const base = state.versions.find((v) => v.id === session.baseVersionId) ?? state.versions[0];
  // Requirements as the user confirmed them on the posting check (removed ones are gone, required/nice may be switched).
  const reqs = session.requirements ?? NO_REQS;
  const analysis = session.analysis ?? NO_ANALYSIS;

  const suggestions = useMemo(
    () =>
      availableSuggestions([...analysis.suggestions, ...session.extraSuggestions], state.facts).filter((s) => reqs.some((r) => r.id === primaryOf(s))),
    [analysis.suggestions, session.extraSuggestions, state.facts, reqs],
  );
  const decisions = session.decisions;
  const tailored = useMemo(() => applyDecisions(base.doc, suggestions, decisions, session.hidden), [base.doc, suggestions, decisions, session.hidden]);
  const states = useMemo(() => {
    const m: Record<string, EvidenceState> = {};
    for (const r of reqs) m[r.id] = reqState(r, state.facts, decisions);
    return m;
  }, [reqs, state.facts, decisions]);

  const isPending = (s: Suggestion) => !decisions[s.id] || decisions[s.id].status === 'pending';
  const isApplied = (s: Suggestion) => !isPending(s) && decisions[s.id].status !== 'skipped';
  const rowSugs = (rid: string) => suggestions.filter((s) => primaryOf(s) === rid);
  const gapAnswers = session.gapAnswers ?? {};
  // A gap the user answered stays under Explore gaps with its bullet points, rather than jumping to another section.
  const groupOf = (r: Requirement): Group =>
    gapAnswers[r.id] ? 'explore' : rowSugs(r.id).some(isPending) ? 'decide' : states[r.id] === 'none' ? 'explore' : 'covered';
  const requiredFirst = (a: Requirement, b: Requirement) => (a.type === b.type ? 0 : a.type === 'required' ? -1 : 1);
  // Within "Review suggestions": required first, then weakest evidence first (the rows a suggestion helps most).
  const RANK: Record<EvidenceState, number> = { clearer: 0, bank: 1, none: 2, on: 3 };
  const decideOrder = (a: Requirement, b: Requirement) => requiredFirst(a, b) || RANK[states[a.id]] - RANK[states[b.id]];
  const groups: Record<Group, Requirement[]> = {
    decide: reqs.filter((r) => groupOf(r) === 'decide').sort(decideOrder),
    explore: reqs.filter((r) => groupOf(r) === 'explore').sort(requiredFirst),
    covered: reqs.filter((r) => groupOf(r) === 'covered').sort(requiredFirst),
  };
  // Display order of every suggestion, used for ←/→ and auto-advance.
  const ordered = [...groups.decide, ...groups.explore, ...groups.covered].flatMap((r) => rowSugs(r.id));

  // Everything starts folded: the three numbered sections show what to look at first.
  const [openReq, setOpenReq] = useState<string | null>(null);
  const [activeSid, setActiveSid] = useState<string | null>(null);
  const [groupOpen, setGroupOpen] = useState<Record<Group, boolean>>({ decide: false, explore: false, covered: false });
  // Left pane: the edited copy with changes marked, the same copy clean, or the original it started from.
  const [paperView, setPaperView] = useState<PaperView>('marked');
  const [pageHeight, setPageHeight] = useState(0);
  const [roomOpen, setRoomOpen] = useState(false);
  const [postingOpen, setPostingOpen] = useState(false);
  const keys = useRef<{ accept: () => void; edit: () => void; skip: () => void } | null>(null);
  const registerKeys = useCallback((h: typeof keys.current) => (keys.current = h), []);

  const openRow = reqs.find((r) => r.id === openReq);
  const openList = openReq ? rowSugs(openReq) : [];
  const active = openList.find((s) => s.id === activeSid) ?? openList.find(isPending) ?? openList[0];

  // Resume highlight: the open card's target line, or the open requirement's evidence.
  const targetId = active ? targetOf(active, isApplied(active)) : null;
  const evidenceFacts = useMemo(() => {
    if (!openRow || active || states[openRow.id] === 'none') return undefined;
    const ids = new Set<string>();
    for (const id of openRow.evidence) {
      ids.add(id);
      const f = state.facts.find((x) => x.id === id);
      if (f?.parentId) ids.add(f.parentId);
    }
    return ids;
  }, [openRow, active, states, state.facts]);

  useEffect(() => {
    if (targetId) document.getElementById(`r-${targetId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [targetId]);
  // Scroll the map to the open row, but not on first load, so the reassuring summary stays in view.
  const prevOpen = useRef(openReq);
  useEffect(() => {
    if (prevOpen.current === openReq) return;
    prevOpen.current = openReq;
    if (openReq) document.getElementById(`row-${openReq}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [openReq]);

  // Open a requirement (and its section, if folded), showing the given suggestion.
  const openAt = (rid: string, sid: string | null) => {
    setOpenReq(rid);
    setActiveSid(sid);
    const r = reqs.find((x) => x.id === rid);
    if (r) setGroupOpen((g) => ({ ...g, [groupOf(r)]: true }));
  };
  const focusSuggestion = (s: Suggestion) => openAt(primaryOf(s), s.id);

  const toggleRow = (r: Requirement) => {
    if (openReq === r.id) {
      setOpenReq(null);
      return;
    }
    const list = rowSugs(r.id);
    setOpenReq(r.id);
    setActiveSid((list.find(isPending) ?? list[0])?.id ?? null);
  };

  const decide = (s: Suggestion, d: Decision) => {
    dispatch({ type: 'decide', id: s.id, decision: d });
    if (s.flag && state.hints.flag) dispatch({ type: 'setHint', key: 'flag', show: false });
    // A gap's bullet points are all shown at once with the answer above them: stay on that row.
    if (gapAnswers[primaryOf(s)]) return;
    // Stay in this row if it has more to decide; otherwise open the next row that needs a decision.
    const sameRow = rowSugs(primaryOf(s)).find((x) => x.id !== s.id && isPending(x));
    const next = sameRow ?? ordered.find((x) => x.id !== s.id && isPending(x));
    if (next) {
      openAt(primaryOf(next), next.id);
    } else {
      setOpenReq(null);
      setActiveSid(null);
    }
  };

  const step = (dir: 1 | -1) => {
    if (!ordered.length) return;
    const i = active ? ordered.indexOf(active) : -1;
    focusSuggestion(ordered[(i + dir + ordered.length) % ordered.length]);
  };

  /** Explore gaps: send the answer; returns a message to show when nothing could be written from it. */
  const answerGap = async (r: Requirement, answer: string): Promise<string | null> => {
    try {
      const out = await gapBullets({
        requirement: r,
        answer,
        // The fact being replaced must not be offered back to the model as existing work.
        facts: state.facts.filter((f) => f.id !== gapAnswers[r.id]?.factId),
        doc: base.doc,
        existingSuggestionIds: [...analysis.suggestions, ...session.extraSuggestions].map((x) => x.id),
      });
      if (!out.fact || !out.suggestions.length || !out.requirementUpdate) return out.needMore || 'Could you say a bit more: what did you build or use, and what was your part?';
      dispatch({ type: 'gapAnswered', reqId: r.id, answer, fact: out.fact, suggestions: out.suggestions, base: out.requirementUpdate.base, evidence: out.requirementUpdate.evidence });
      setActiveSid(out.suggestions[0].id);
      return null;
    } catch (e) {
      return `That didn’t go through. ${userMessage(e)}`;
    }
  };

  // Keyboard shortcuts for the open card.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (postingOpen || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (keys.current && e.key.toLowerCase() === 'a') keys.current.accept();
      else if (keys.current && e.key.toLowerCase() === 'e') keys.current.edit();
      else if (keys.current && e.key.toLowerCase() === 's') keys.current.skip();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (session.phase === 'summary')
    return (
      <Summary
        suggestions={suggestions}
        decisions={decisions}
        tailored={tailored}
        company={session.company}
        role={session.role}
        link={session.link}
        baseName={base.name}
      />
    );

  const onBulletClick = (b: Bullet) => {
    const s = suggestions.find((x) => targetOf(x, isApplied(x)) === b.id);
    if (s) focusSuggestion(s);
    else if (b.factId) dispatch({ type: 'toast', text: `From fact ${b.factId}. No suggestion for this line.` });
  };

  const decidedCount = suggestions.filter((s) => !isPending(s)).length;
  const lowRisk = suggestions.filter((s) => isPending(s) && s.kind === 'wording' && !s.flag && !hasPlaceholder(s.suggested));
  const required = reqs.filter((r) => r.type === 'required');
  const reqWithEvidence = required.filter((r) => states[r.id] !== 'none').length;
  const pendingCount = suggestions.length - decidedCount;

  const renderBody = (r: Requirement) => {
    const list = rowSugs(r.id);
    const answered = gapAnswers[r.id];
    if (answered || (states[r.id] === 'none' && !list.length)) {
      const cards = answered ? list.filter((s) => s.sources.includes(answered.factId)) : [];
      return (
        <GapPanel
          key={r.id}
          r={r}
          answer={answered?.answer}
          count={cards.length}
          pending={cards.filter(isPending).length}
          onSubmit={(text) => answerGap(r, text)}
          onSkip={() => setOpenReq(null)}
        >
          {cards.length > 0 && (
            <GapBulletsCard
              cards={cards}
              answer={answered?.answer ?? ''}
              decisions={decisions}
              addsTo={addsTo(cards[0], base.doc)}
              onDecide={(ds) => {
                for (const [id, d] of ds) dispatch({ type: 'decide', id, decision: d });
              }}
            />
          )}
        </GapPanel>
      );
    }
    if (list.length && active) {
      const i = list.indexOf(active);
      return (
        <>
        <SuggestionCard
          s={active}
          decision={decisions[active.id]}
          pos={{ i, n: list.length }}
          onPrev={() => setActiveSid(list[(i - 1 + list.length) % list.length].id)}
          onNext={() => setActiveSid(list[(i + 1) % list.length].id)}
          primaryReqId={r.id}
          reqs={reqs}
          onDecide={(d) => decide(active, d)}
          onUndo={() => dispatch({ type: 'decide', id: active.id, decision: { status: 'pending' } })}
          registerKeys={registerKeys}
          showFlagHint={state.hints.flag}
        />
        </>
      );
    }
    return <EvidenceBody r={r} />;
  };

  const renderRow = (r: Requirement, g: Group) => {
    const st = states[r.id];
    const list = rowSugs(r.id);
    const pend = list.filter(isPending).length;
    const open = openReq === r.id;
    const openPending = open && !!active && isPending(active);
    // The row is the card. Raised = needs a decision; flat = done or optional.
    const shell = openPending
      ? 'border-ink bg-paper shadow-brut'
      : open
        ? 'border-ink bg-paper'
        : g === 'decide'
          ? 'border-ink bg-paper shadow-brut-sm hover:shadow-brut'
          : g === 'explore'
            ? 'border-dashed border-ink/60 bg-transparent hover:bg-paper'
            : 'border-transparent bg-transparent hover:border-ink/40 hover:bg-paper';
    return (
      <li key={r.id} id={`row-${r.id}`} className={`scroll-mt-3 rounded-xl border-2 transition-shadow ${shell}`}>
        <button onClick={() => toggleRow(r)} aria-expanded={open} title={r.text} className="flex w-full items-center gap-2.5 px-3 py-2 text-left">
          <EvidenceSwatch state={st} size="sm" />
          <span className="min-w-0 flex-1 truncate">
            <span className="font-bold">{r.short}</span>
            {r.type === 'nice' && <span className="ml-1.5 text-xs text-slate-500">nice-to-have</span>}
          </span>
          <span className="shrink-0 text-xs text-slate-600">
            {EVIDENCE[st].label}
            {pend > 0 && <span className="ml-1.5 rounded-full bg-ink px-1.5 font-bold text-paper">{pend}</span>}
          </span>
        </button>
        {open && <div className="border-t-2 border-ink px-3 pb-3 pt-2.5">{renderBody(r)}</div>}
      </li>
    );
  };

  return (
    <div className="flex h-full flex-col">
      {/* Context bar */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b-2 border-ink bg-accent-soft px-4 py-2.5">
        <div className="min-w-0">
          <div className="truncate text-sm">
            Tailoring for <strong>{session.company}</strong> · {session.role}
          </div>
          <div className="text-xs font-medium text-slate-700">
            Started from <strong>{base.name}</strong> · {base.name} stays unchanged
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 text-xs font-bold" aria-live="polite">
            <div className="h-3 w-32 overflow-hidden rounded-full border-2 border-ink bg-paper" aria-hidden>
              <div className="h-full bg-accent-strong transition-all" style={{ width: `${(decidedCount / Math.max(1, suggestions.length)) * 100}%` }} />
            </div>
            {decidedCount} of {suggestions.length} reviewed
          </div>
          {!state.hints.howTo && (
            <Button size="sm" variant="ghost" onClick={() => dispatch({ type: 'setHint', key: 'howTo', show: true })}>How this works</Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setPostingOpen(true)}>View posting</Button>
          <Button size="sm" variant="primary" onClick={() => dispatch({ type: 'setPhase', phase: 'summary' })}>Finish review →</Button>
        </div>
      </div>

      {state.hints.howTo && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b-2 border-ink bg-blue-soft px-4 py-2 text-sm" role="note" aria-label="How this works">
          <ol className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {[
              ['Review each suggestion', 'accept, edit or skip'],
              ['Explore gaps', 'optional'],
              ['Finish review', 'save your copy'],
            ].map(([step, note], i) => (
              <li key={step} className="flex items-center gap-2">
                {i > 0 && <span aria-hidden className="text-slate-500">→</span>}
                <span className="flex h-5 w-5 items-center justify-center rounded-full border-2 border-ink bg-paper text-[11px] font-bold">{i + 1}</span>
                <span>
                  <strong>{step}</strong> <span className="text-slate-600">({note})</span>
                </span>
              </li>
            ))}
          </ol>
          <Button size="sm" className="ml-auto" onClick={() => dispatch({ type: 'setHint', key: 'howTo', show: false })}>
            Got it ✕
          </Button>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,9fr)_minmax(0,11fr)]">
        {/* Left: the resume (calm document) */}
        <main className="overflow-auto bg-[#EFEAE0] px-3 py-6 xl:px-5">
          <div className="mx-auto mb-3 max-w-[680px] rounded-lg border-2 border-ink bg-paper text-xs">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-1.5">
              {paperView === 'original' ? (
                <span className="font-medium text-slate-700">
                  <strong>{base.name}</strong> as it was. Grey lines are the ones your edits change.
                </span>
              ) : (
                <>
              <strong>Tailored copy</strong>
              <FitMeter textEnd={pageHeight} />
              {pageHeight > PAGE_LIMIT ? (
                <Button size="sm" variant="primary" onClick={() => setRoomOpen((o) => !o)} aria-expanded={roomOpen}>
                  Make room{session.hidden.length ? ` (${session.hidden.length} hidden)` : ''}
                </Button>
              ) : session.hidden.length > 0 ? (
                <button className="text-xs font-bold underline decoration-2 underline-offset-2 hover:text-accent-strong" onClick={() => setRoomOpen((o) => !o)} aria-expanded={roomOpen}>
                  {session.hidden.length} line{session.hidden.length === 1 ? '' : 's'} hidden
                </button>
              ) : null}
                </>
              )}
              <div className="ml-auto flex overflow-hidden rounded-md border-2 border-ink" role="group" aria-label="Resume view">
                {PAPER_VIEWS.map(([v, label]) => (
                  <button
                    key={v}
                    aria-pressed={paperView === v}
                    className={`px-2 py-0.5 font-bold ${paperView === v ? 'bg-ink text-paper' : 'bg-paper hover:bg-cream'}`}
                    onClick={() => setPaperView(v)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {paperView !== 'original' && roomOpen && (pageHeight > PAGE_LIMIT || session.hidden.length > 0) && <MakeRoom trims={analysis.trims} hidden={session.hidden} base={base.doc} onToggle={(id) => dispatch({ type: 'toggleTrim', bulletId: id })} />}
          </div>
          {paperView === 'original' ? (
            // Not measured: the fit meter always describes the tailored copy.
            <ResumePaper
              key="original"
              doc={base.doc}
              marks={originalMarks(suggestions, decisions, session.hidden)}
              targetId={targetId}
              evidenceFacts={evidenceFacts}
              onBulletClick={onBulletClick}
            />
          ) : (
            <ResumePaper
              key="tailored"
              showPageBreak
              onMeasure={setPageHeight}
              doc={tailored}
              targetId={targetId}
              evidenceFacts={evidenceFacts}
              showChanges={paperView === 'marked'}
              onBulletClick={onBulletClick}
            />
          )}
        </main>

        {/* Right: evidence map — requirements with their suggestions inline */}
        <aside className="order-first overflow-auto border-b-2 border-ink bg-cream px-4 py-5 lg:order-none lg:border-b-0 lg:border-l-2 xl:px-8" aria-label="Evidence map">
          <div className="mx-auto max-w-[760px] space-y-4 2xl:max-w-[880px]">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-2xl">Evidence map</h2>
                {lowRisk.length > 0 && (
                  <Button
                    size="sm"
                    title="“Wording only” edits with no flags or placeholders"
                    onClick={() => {
                      dispatch({ type: 'decideMany', ids: lowRisk.map((s) => s.id), decision: { status: 'accepted' } });
                      dispatch({ type: 'toast', text: `Accepted ${lowRisk.map((s) => s.id).join(', ')}. You can undo each one.` });
                      if (active && lowRisk.includes(active)) {
                        const next = ordered.find((x) => isPending(x) && !lowRisk.includes(x));
                        if (next) focusSuggestion(next);
                      }
                    }}
                  >
                    Accept {lowRisk.length} low-risk
                  </Button>
                )}
              </div>
              <p className="mt-2 text-lg text-slate-700">
                <strong className="text-ink">{evidenceLine(reqWithEvidence, required.length)}</strong>{' '}
                {suggestions.length === 0 ? 'No edits to suggest.' : pendingCount > 0 ? `${pendingCount} suggested edit${pendingCount === 1 ? ' is' : 's are'} waiting.` : 'All suggestions reviewed.'}
              </p>
            </div>

            {pendingCount === 0 && (
              <div className="rounded-xl border-2 border-ink bg-found-soft p-3 text-center text-sm font-bold">
                {suggestions.length === 0
                  ? groups.explore.length > 0
                    ? 'No edits to suggest: what’s covered is already on your resume, and the gaps need real experience first (see Explore gaps). '
                    : 'No edits to suggest: your resume already shows what this posting asks for. '
                  : 'Ready to save your copy. '}
                <button className="underline decoration-2 underline-offset-2" onClick={() => dispatch({ type: 'setPhase', phase: 'summary' })}>
                  See summary →
                </button>
              </div>
            )}

            {(['decide', 'explore', 'covered'] as Group[]).map((g, i) => {
              if (groups[g].length === 0) return null;
              const startHere = g === 'decide' && pendingCount > 0;
              // Hierarchy: the section to start with is raised; optional is dashed; done is flat.
              const head = startHere
                ? 'border-ink bg-paper shadow-brut-sm hover:shadow-brut'
                : g === 'explore'
                  ? 'border-dashed border-ink bg-paper/70 hover:bg-paper'
                  : 'border-ink/40 bg-paper/50 hover:bg-paper';
              return (
                <section key={g} aria-label={GROUP_LABEL[g]}>
                  <button
                    className={`flex w-full items-start gap-4 rounded-xl border-2 px-4 py-4 text-left transition-shadow ${head}`}
                    onClick={() => setGroupOpen((o) => ({ ...o, [g]: !o[g] }))}
                    aria-expanded={groupOpen[g]}
                  >
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-ink text-base font-bold ${startHere ? 'bg-accent-strong text-paper' : 'bg-paper'}`}>
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="text-xl font-bold leading-tight">{GROUP_LABEL[g]}</span>
                        <span className="text-base text-slate-600">
                          {groups[g].length} requirement{groups[g].length === 1 ? '' : 's'}
                        </span>
                        {startHere && <span className="rounded-full bg-ink px-2.5 py-0.5 text-xs font-bold text-paper">Start here</span>}
                      </span>
                      <span className="mt-0.5 block text-sm text-slate-600">{GROUP_NOTE[g]}</span>
                      {!groupOpen[g] && (
                        <span className="mt-3 flex flex-wrap gap-2">
                          {groups[g].map((r) => (
                            <span key={r.id} className="inline-flex items-center gap-1.5 rounded-md border border-ink/30 bg-cream px-2 py-1 text-xs font-bold">
                              <EvidenceSwatch state={states[r.id]} size="sm" />
                              {r.short}
                            </span>
                          ))}
                        </span>
                      )}
                    </span>
                    <span aria-hidden className="mt-1 text-xl font-bold leading-none">{groupOpen[g] ? '▾' : '▸'}</span>
                  </button>
                  {groupOpen[g] && <ul className="mt-2 space-y-1.5 pl-6">{groups[g].map((r) => renderRow(r, g))}</ul>}
                </section>
              );
            })}
          </div>
        </aside>
      </div>

      {postingOpen && (
        <Modal title={`${session.company} · ${session.role}`} onClose={() => setPostingOpen(false)} wide>
          {session.link && <p className="mb-3 truncate text-xs text-slate-500">{session.link}</p>}
          <pre className="whitespace-pre-wrap font-sans text-sm text-slate-800">{session.postingText}</pre>
        </Modal>
      )}
    </div>
  );
}

function EvidenceBody({ r }: { r: Requirement }) {
  const { state } = useStore();
  const facts = state.facts.filter((f) => r.evidence.includes(f.id));
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-700">{r.note}</p>
      {facts.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {facts.map((f) => (
            <li key={f.id} className="inline-flex items-center gap-1.5 rounded-lg border-2 border-ink bg-paper px-2 py-1 text-xs">
              <Chip className={f.origin === 'user' ? 'bg-bank' : ''}>{f.id}</Chip>
              <span className="font-medium">{f.title}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-slate-500">The highlighted lines in your resume show where this evidence appears.</p>
    </div>
  );
}

/** "You have evidence for all 6 required items." / "You meet both required items." / "You have evidence for 4 of 6 required items." */
function evidenceLine(have: number, total: number): string {
  if (total === 0) return 'This posting lists no required items.';
  if (have < total) return `You have evidence for ${have} of ${total} required items.`;
  if (total === 1) return 'You meet the one required item.';
  if (total === 2) return 'You meet both required items.';
  return `You have evidence for all ${total} required items.`;
}

/**
 * Explore gaps: one question per requirement. The answer is saved as a fact and turned into bullet points
 * (the children), shown below as compact cards. "Change answer" reopens the form; a new answer replaces the old one.
 */
function GapPanel({ r, answer, count, pending, onSubmit, onSkip, children }: { r: Requirement; answer?: string; count: number; pending: number; onSubmit: (text: string) => Promise<string | null>; onSkip: () => void; children: ReactNode }) {
  const [editing, setEditing] = useState(!answer);
  const [text, setText] = useState(answer ?? '');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const submit = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setNote('');
    const problem = await onSubmit(t);
    setBusy(false);
    if (problem) setNote(problem);
    else setEditing(false);
  };

  if (!editing && answer)
    return (
      <div className="space-y-3">
        <p className="rounded-xl border-2 border-ink bg-bank-soft px-3 py-2.5 text-sm" role="status">
          <strong>Saved to your facts.</strong> “{answer}”{' '}
          <button className="font-bold underline decoration-2 underline-offset-2" onClick={() => { setText(answer); setEditing(true); }}>
            Change answer
          </button>
        </p>
        <p className="text-sm font-bold">
          {pending > 0 ? `${count} bullet point${count === 1 ? '' : 's'} to review` : `${count} bullet point${count === 1 ? '' : 's'}, reviewed`}
        </p>
        <div className="space-y-3">{children}</div>
      </div>
    );

  const id = `gap-${r.id}`;
  return (
    <div className="space-y-3">
      <p className="text-sm leading-relaxed">Not on your resume yet. Share a little about any related experience, and we’ll write resume bullet points for you to review.</p>
      <div>
        <label htmlFor={id} className="text-sm font-bold">What have you done with {r.short}?</label>
        <textarea
          id={id}
          className="mt-1.5 h-24 w-full p-2.5 text-sm"
          placeholder="A project, course, internship or hackathon. What did you build or use, and what was your part?"
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={busy}
        />
      </div>
      {note && <p className="rounded-lg border-2 border-dashed border-ink bg-paper px-3 py-2 text-sm" role="alert">{note}</p>}
      <p className="text-xs text-slate-600">Only include things you’ve actually done. We never add skills you don’t have.</p>
      <div className="flex flex-wrap items-center gap-4">
        <Button variant="primary" onClick={() => void submit()} disabled={!text.trim() || busy}>
          {busy ? 'Writing…' : 'Write bullet points'}
        </Button>
        {answer ? (
          <button className="text-sm font-bold underline decoration-2 underline-offset-2" onClick={() => { setEditing(false); setNote(''); }} disabled={busy}>
            Cancel
          </button>
        ) : (
          <button className="text-sm font-bold underline decoration-2 underline-offset-2" onClick={onSkip} disabled={busy}>
            Skip this one
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * The bullet points written from one gap answer, reviewed together: one Accept / Edit / Skip for the set.
 * Edit opens every line at once; an emptied line is left out. Saved as written, with no extra checks.
 */
function GapBulletsCard({ cards, answer, decisions, addsTo: where, onDecide }: { cards: Suggestion[]; answer: string; decisions: Record<string, Decision>; addsTo: string; onDecide: (ds: [string, Decision][]) => void }) {
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<string[]>([]);
  const all = (d: Decision) => cards.map((c) => [c.id, d] as [string, Decision]);
  const status = cards.map((c) => decisions[c.id]?.status ?? 'pending');
  const decided = status.every((x) => x !== 'pending');
  const skippedAll = status.every((x) => x === 'skipped');
  const placeholder = cards.some((c) => hasPlaceholder(c.suggested));
  const shown = (c: Suggestion) => decisions[c.id]?.text ?? c.suggested;
  const n = cards.length;
  const estimated = !decided && cards.some((c) => estimatedNumbers(shown(c), answer).length > 0);

  const startEdit = () => {
    setDrafts(cards.map(shown));
    setEditing(true);
  };
  const saveEdit = () => {
    onDecide(
      cards.map((c, i) => {
        const t = (drafts[i] ?? '').trim();
        if (!t) return [c.id, { status: 'skipped' }];
        return [c.id, t === c.suggested ? { status: 'accepted' } : { status: 'edited', text: t }];
      }),
    );
    setEditing(false);
  };

  return (
    <div className={`overflow-hidden rounded-xl border-2 border-ink bg-paper ${decided ? '' : 'shadow-brut-sm'}`}>
      {decided && (
        <div className={`flex items-center justify-between border-b-2 border-ink px-3 py-1.5 text-xs font-bold ${skippedAll ? 'bg-slate-100' : 'bg-found'}`}>
          <span>{skippedAll ? '⤼ Skipped' : `✓ Added ${status.filter((x) => x !== 'skipped').length} of ${n} to your copy`}</span>
          <Button size="sm" onClick={() => onDecide(all({ status: 'pending' }))}>Undo</Button>
        </div>
      )}
      <div className="space-y-3 p-3">
        <p className="text-xs text-slate-600">
          Adds to <strong className="text-ink">{where}</strong>
        </p>
        {editing ? (
          <div className="space-y-2">
            {cards.map((c, i) => (
              <textarea
                key={c.id}
                autoFocus={i === 0}
                aria-label={`Bullet point ${i + 1}`}
                className="h-16 w-full p-2 text-sm"
                value={drafts[i] ?? ''}
                onChange={(e) => setDrafts((d) => d.map((x, j) => (j === i ? e.target.value : x)))}
              />
            ))}
            <p className="text-xs text-slate-600">Clear a line to leave it out.</p>
            <div className="flex gap-2">
              <Button variant="primary" onClick={saveEdit} disabled={drafts.every((d) => !d.trim())}>Save</Button>
              <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <>
            <ul className="space-y-2">
              {cards.map((c) => (
                <li key={c.id} className={`rounded-lg bg-accent-soft px-3 py-2.5 text-sm font-medium ${decisions[c.id]?.status === 'skipped' ? 'text-slate-400 line-through' : 'text-ink'}`}>
                  <MarkEstimates text={shown(c)} answer={answer} />
                </li>
              ))}
            </ul>
            {estimated && <p className="text-xs text-slate-600">Numbers with a dotted underline are estimates. Edit them to your real figures.</p>}
            {!decided && (
              <>
                {placeholder && <p className="text-xs text-slate-600">Choose Edit to fill in or remove the [placeholder].</p>}
                <div className="grid grid-cols-3 gap-2">
                  <Button variant="primary" onClick={() => onDecide(all({ status: 'accepted' }))} disabled={placeholder}>
                    {n === 1 ? 'Accept' : n === 2 ? 'Accept both' : 'Accept all'}
                  </Button>
                  <Button onClick={startEdit}>Edit</Button>
                  <Button onClick={() => onDecide(all({ status: 'skipped' }))}>Skip</Button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const NUMBER = /\d[\d,.]*\+?%?/g;
/** Numbers in a bullet that the user's answer doesn't contain (the model estimated them). */
function estimatedNumbers(text: string, answer: string): string[] {
  const said = answer.replace(/,/g, '');
  return (text.match(NUMBER) ?? []).filter((n) => !said.includes(n.replace(/[,+%]|\.$/g, '')));
}

/** Underlines estimated numbers so they're easy to check, without blocking anything. */
function MarkEstimates({ text, answer }: { text: string; answer: string }) {
  const est = new Set(estimatedNumbers(text, answer));
  if (!est.size) return <>{text}</>;
  return (
    <>
      {text.split(/(\d[\d,.]*\+?%?)/g).map((part, i) =>
        est.has(part) ? (
          <span key={i} className="underline decoration-slate-500 decoration-dotted decoration-2 underline-offset-4" title="Estimate: change it to your real number">
            {part}
          </span>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

/** One-page fit. Fits = a plain "you're good"; over = how far over, in the "partial" status color (not the flag red). */
function FitMeter({ textEnd }: { textEnd: number }) {
  if (!textEnd) return null;
  if (textEnd <= PAGE_LIMIT)
    return (
      <span className="font-medium" aria-live="polite">
        <span className="text-found-strong">✓</span> You’re good: fits on one page
      </span>
    );
  const lines = Math.max(1, Math.ceil((textEnd - PAGE_LIMIT) / LINE_H));
  return (
    <span className="rounded bg-partial-soft px-1.5 py-0.5 font-bold" aria-live="polite">
      ◐ Over one page by ~{lines} line{lines === 1 ? '' : 's'}
    </span>
  );
}

/** Lines that earn the least space for this posting. Hiding affects this copy only. */
function MakeRoom({ trims, hidden, base, onToggle }: { trims: Trim[]; hidden: string[]; base: import('../../types').ResumeDoc; onToggle: (id: string) => void }) {
  const text = (id: string) => {
    for (const s of base.sections) for (const e of s.entries) for (const b of e.bullets) if (b.id === id) return b.text;
    return null;
  };
  const items = trims.filter((t) => text(t.bulletId));
  return (
    <div className="border-t-2 border-ink px-3 py-2.5">
      <p className="mb-1.5 text-slate-600">Lines that earn the least space for this posting. Hiding them affects this copy only; your master keeps them.</p>
      <ul className="space-y-1">
        {items.map((t) => (
          <li key={t.bulletId}>
            <label className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-1 hover:bg-cream">
              <input type="checkbox" className="mt-0.5" checked={hidden.includes(t.bulletId)} onChange={() => onToggle(t.bulletId)} />
              <span>
                <span className={`font-serif text-[13px] ${hidden.includes(t.bulletId) ? 'text-slate-400 line-through' : 'text-ink'}`}>{text(t.bulletId)}</span>
                <span className="block text-slate-600">{t.reason}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
