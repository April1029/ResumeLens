import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useStore } from '../state/store';
import { Button, Card, Chip, EvidenceBadge, Logo } from '../components/ui';
import { LensOpening } from './LensOpening';
import type { EvidenceState } from '../types';

/**
 * Landing / warm-up screen, shown before the setup stepper.
 * A short scripted mini-demo shows the core idea (requirement → evidence → reviewed edit)
 * using the real demo data, then hands off to the upload step.
 *
 * Stages: 0 idle · 1 tests found · 2 CI/CD could be clearer · 3 suggestion card
 *         4 accepted · 5 Kubernetes no evidence · 6 done
 */
const TIMINGS = [700, 1900, 3100, 5000, 6600, 7800];
const FINAL = 6;

const OLD_LINE = 'Set up GitHub Actions workflow to run tests on every push';
const NEW_LINE = 'Set up a CI pipeline (GitHub Actions) that runs the test suite on every push';

function usePrefersReducedMotion() {
  const q = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  return q?.matches ?? false;
}

function useStage(runId: number, started: boolean) {
  const reduced = usePrefersReducedMotion();
  const [stage, setStage] = useState(reduced ? FINAL : 0);
  useEffect(() => {
    if (reduced) {
      setStage(FINAL);
      return;
    }
    setStage(0);
    if (!started) return;
    // Give the hero ~0.6s to rise before the demo starts moving.
    const timers = TIMINGS.map((t, i) => window.setTimeout(() => setStage(i + 1), t + 600));
    return () => timers.forEach(clearTimeout);
  }, [runId, reduced, started]);
  return stage;
}

/** True once `ref` has been at least ~40% on screen (after `enabled`), so the demo never plays out of view. */
function useSeenOnce(ref: React.RefObject<HTMLElement>, enabled: boolean) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!enabled || seen || !ref.current) return;
    if (typeof IntersectionObserver === 'undefined') return setSeen(true);
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { threshold: 0.4 });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [ref, enabled, seen]);
  return seen;
}

/** Hidden (but laid out) until the opening finishes, then rises in with a stagger. */
function rise(shown: boolean, delay: number): { className: string; style?: CSSProperties } {
  return shown ? { className: 'motion-safe:animate-rise', style: { animationDelay: `${delay}ms` } } : { className: 'invisible' };
}

export function Intro() {
  const { dispatch } = useStore();
  const reduced = usePrefersReducedMotion();
  const iconRef = useRef<HTMLSpanElement>(null);
  // opening (lens metaphor) → arrived (wordmark slides out of the lens) → done (hero + demo)
  const [phase, setPhase] = useState<'opening' | 'arrived' | 'done'>(reduced ? 'done' : 'opening');
  const done = phase === 'done';
  const [runId, setRunId] = useState(0);
  const demoRef = useRef<HTMLDivElement>(null);
  const demoSeen = useSeenOnce(demoRef, done);
  const stage = useStage(runId, done && demoSeen);
  const r = (delay: number) => rise(done, delay);

  return (
    <div className="min-h-full px-4 py-10">
      {phase !== 'done' && (
        <LensOpening targetRef={iconRef} onArrive={() => setPhase((p) => (p === 'opening' ? 'arrived' : p))} onDone={() => setPhase('done')} />
      )}
      <div className="mx-auto max-w-5xl">
        <div className="text-center">
          <Logo
            iconRef={iconRef}
            ripple={phase !== 'opening' && !reduced}
            wordmarkClassName={`transition-all duration-500 ease-out ${phase === 'opening' ? '-translate-x-4 opacity-0' : 'translate-x-0 opacity-100'}`}
          />
        </div>

        <div style={r(80).style} className={`mx-auto mt-8 max-w-2xl text-center ${r(80).className}`}>
          <h1 className="text-balance text-3xl leading-tight sm:text-5xl">
            Tailor your resume{' '}
            <span className="box-decoration-clone bg-[linear-gradient(transparent_62%,theme(colors.accent.DEFAULT)_62%,theme(colors.accent.DEFAULT)_92%,transparent_92%)] px-1">
              without making things up.
            </span>
          </h1>
          <p className="mt-4 text-base text-slate-600 sm:text-lg">
            See which requirements your resume already proves, and why every edit is suggested. You decide on each change.
          </p>
          <div className="mt-7 flex flex-col items-center gap-2">
            <Button variant="primary" className="px-6 py-3 text-base" onClick={() => dispatch({ type: 'goStep', step: 'welcome' })}>
              Get started →
            </Button>
            <p className="text-xs text-slate-500">About 3 minutes to set up. You do it once; every application reuses it.</p>
          </div>
        </div>

        <section style={r(260).style} className={`mt-14 ${r(260).className}`} aria-labelledby="how-it-works">
          <div className="mb-4 flex items-baseline justify-between gap-3">
            <h2 id="how-it-works" className="text-xs font-bold uppercase tracking-widest text-slate-500">How it works</h2>
            <button
              className="text-xs font-bold text-slate-500 underline decoration-2 underline-offset-2 hover:text-accent-strong disabled:invisible"
              onClick={() => setRunId((n) => n + 1)}
              disabled={stage < FINAL}
            >
              ↻ Replay
            </button>
          </div>
          <div className="grid gap-5 md:grid-cols-[250px_1fr] md:items-start">
            <StepRail stage={stage} />
            <div ref={demoRef}>
              <DemoScene stage={stage} />
            </div>
          </div>
        </section>

        <div style={r(400).style} className={`mt-10 text-center ${r(400).className}`}>
          <button className="text-xs font-bold underline decoration-2 underline-offset-2 hover:text-accent-strong" onClick={() => dispatch({ type: 'returningUser' })}>
            Demo: skip setup and open as a returning user →
          </button>
        </div>
      </div>
    </div>
  );
}

/** Narrates the demo: the step being shown is highlighted, so the eye knows what to watch. */
const STEPS = [
  { title: 'Match the posting', body: 'Each requirement is checked against your resume. Evidence, not a score.' },
  { title: 'Review each edit', body: 'Every suggestion cites a fact you gave us. Accept, edit, or skip.' },
  { title: 'Gaps stay gaps', body: 'We never write in a skill you don’t have. You get options instead.' },
];
const stepFor = (stage: number) => (stage <= 1 ? 0 : stage <= 4 ? 1 : 2);

function StepRail({ stage }: { stage: number }) {
  const current = stepFor(stage);
  const finished = stage >= FINAL;
  return (
    <ol className="grid gap-2 sm:grid-cols-3 md:grid-cols-1">
      {STEPS.map((st, i) => {
        const active = !finished && i === current;
        const done = finished || i < current;
        return (
          <li
            key={st.title}
            aria-current={active ? 'step' : undefined}
            className={`rounded-xl border-2 p-3 transition-all duration-300 ${
              active ? 'border-ink bg-accent-soft' : done ? 'border-ink bg-paper' : 'border-transparent opacity-50'
            }`}
          >
            <div className="flex items-center gap-2">
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-ink text-xs font-bold transition-colors ${
                  active ? 'bg-accent' : done ? 'bg-ink text-paper' : 'bg-paper'
                }`}
                style={{ borderRadius: 9999 }}
              >
                {done && !active ? '✓' : i + 1}
              </span>
              <span className="font-bold">{st.title}</span>
            </div>
            <p className="mt-1 pl-8 text-sm text-slate-600">{st.body}</p>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------- the mini-demo ---------- */

type Req = { label: string; type: string; at: number; status: EvidenceState };
const REQS: Req[] = [
  { label: 'Experience writing automated tests', type: 'Required', at: 1, status: 'on' },
  { label: 'CI/CD experience (we use GitLab CI)', type: 'Nice to have', at: 2, status: 'clearer' },
  { label: 'Familiarity with Kubernetes', type: 'Nice to have', at: 5, status: 'none' },
];

function DemoScene({ stage }: { stage: number }) {
  const active = stage === 1 ? 0 : stage >= 2 && stage <= 4 ? 1 : stage === 5 ? 2 : -1;
  const cicdStatus: EvidenceState = stage >= 4 ? 'on' : 'clearer';

  return (
    <Card className="overflow-hidden">
      <p className="sr-only">
        Example: the posting asks for automated tests, which your resume already shows. It asks for CI/CD, which your resume shows as GitHub Actions, so ResumeLens
        suggests clearer wording based on your ClubHub project, and you accept it. It also asks for Kubernetes; there is no evidence yet, which is common for a
        nice-to-have.
      </p>
      <div aria-hidden className="grid gap-0 md:grid-cols-[1fr_1.25fr]">
        {/* Posting */}
        <div className="border-b-2 border-ink bg-cream p-5 md:border-b-0 md:border-r-2" style={{ borderRadius: 0 }}>
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Job posting</span>
            <span className="text-xs font-medium text-slate-500">Lumen Labs · SWE Intern</span>
          </div>
          <ul className="space-y-2.5">
            {REQS.map((r, i) => {
              const reached = stage >= r.at;
              const status = i === 1 ? cicdStatus : r.status;
              return (
                <li
                  key={r.label}
                  className={`rounded-lg border-2 border-ink bg-paper p-3 transition-all duration-300 ${
                    active === i ? 'scale-[1.02] ring-[3px] ring-accent-strong ring-offset-2 ring-offset-cream' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-medium">{r.label}</span>
                    <span className="shrink-0 text-[10px] font-bold uppercase text-slate-500">{r.type}</span>
                  </div>
                  <div className="mt-2 h-6">
                    {reached && (
                      <span key={status} className="inline-block origin-left motion-safe:animate-pop">
                        <EvidenceBadge state={status} />
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <div
            className={`mt-3 rounded-lg border-2 border-dashed border-ink bg-paper p-3 text-xs transition-all duration-500 ${
              stage >= 5 ? 'translate-y-0 opacity-100' : 'translate-y-1 opacity-0'
            }`}
          >
            That’s common for a nice-to-have. Reframe a related skill, add a real experience, or plan to learn it.
          </div>
        </div>

        {/* Resume + suggestion */}
        <div className="p-5">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-500">Your resume</span>
          <div className="mt-3 border-1 border-slate-300 bg-white p-4 font-serif text-[13px] leading-relaxed text-slate-800" style={{ borderRadius: 4 }}>
            <div className="font-bold">ClubHub (Flask, PostgreSQL, Docker)</div>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              <li className="px-1 text-slate-500">Made a web app for campus club events using Flask</li>
              <ResumeLine highlight={stage >= 1 ? 'on' : null} pulse={active === 0}>Wrote unit tests for the backend</ResumeLine>
              <ResumeLine highlight={stage >= 2 ? cicdStatus : null} pulse={active === 1}>
                <span key={stage >= 4 ? 'new' : 'old'} className="motion-safe:animate-rise">{stage >= 4 ? NEW_LINE : OLD_LINE}</span>
              </ResumeLine>
              <li className="px-1 text-slate-500">Packaged the app with Docker for easy setup</li>
            </ul>
          </div>

          <SuggestionPreview stage={stage} />
        </div>
      </div>
    </Card>
  );
}

function ResumeLine({ highlight, pulse, children }: { highlight: EvidenceState | null; pulse: boolean; children: React.ReactNode }) {
  const bg = highlight === 'on' ? 'bg-found-soft' : highlight === 'clearer' ? 'bg-partial-soft' : 'bg-transparent';
  return (
    <li className={`rounded px-1 transition-colors duration-500 ${bg} ${pulse ? 'outline outline-2 outline-offset-1 outline-accent-strong' : ''}`}>{children}</li>
  );
}

function SuggestionPreview({ stage }: { stage: number }) {
  const shown = stage >= 3;
  const accepted = stage >= 4;
  return (
    <div className={`mt-4 transition-all duration-500 ${shown ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'}`}>
      <div className={`rounded-xl border-2 border-ink p-4 transition-colors duration-300 ${accepted ? 'bg-cream' : 'bg-paper'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wide">Suggested edit · CI/CD</span>
          <span className="flex items-center gap-1 text-xs text-slate-600">
            From your fact <Chip>P1 · ClubHub</Chip>
          </span>
        </div>
        <p className="mt-2 text-sm text-slate-500 line-through decoration-2">{OLD_LINE}</p>
        <p className="mt-1 rounded-md bg-accent-soft px-1.5 py-0.5 text-sm font-medium">{NEW_LINE}</p>
        <p className="mt-2 text-xs text-slate-600">
          <strong>Why:</strong> the posting says “CI/CD.” GitHub Actions does the same job as GitLab CI, so you don’t need to name GitLab.
        </p>
        <div className="mt-3 flex gap-2 text-xs font-bold">
          {accepted ? (
            <span className="rounded-md border-2 border-ink bg-found px-2.5 py-1 motion-safe:animate-rise">✓ Accepted by you</span>
          ) : (
            <>
              <span className="rounded-md border-2 border-ink bg-accent px-2.5 py-1">Accept</span>
              <span className="rounded-md border-2 border-ink bg-paper px-2.5 py-1">Edit</span>
              <span className="rounded-md border-2 border-transparent px-2.5 py-1">Skip</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
