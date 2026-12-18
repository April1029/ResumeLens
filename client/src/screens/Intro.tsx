import { useRef, useState, type CSSProperties } from 'react';
import { useStore } from '../state/store';
import { Card, Chip, EvidenceBadge, Logo, PRESSABLE } from '../components/ui';
import { LensOpening } from './LensOpening';

/**
 * Landing screen, shown before the setup stepper: the lens opening, the promise, one button.
 * Kept light on purpose: a still snapshot of the product fills the space instead of an animated demo, and
 * how the steps work is explained in the workspace when the user gets there (the "How this works" strip).
 */
const PROMISES = ['Evidence, not a score', 'Every edit cites your facts', 'Gaps stay gaps'];

function usePrefersReducedMotion() {
  const q = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  return q?.matches ?? false;
}

/** Hidden (but laid out) until the opening finishes, then rises in with a stagger. */
function rise(shown: boolean, delay: number): { className: string; style?: CSSProperties } {
  return shown ? { className: 'motion-safe:animate-rise', style: { animationDelay: `${delay}ms` } } : { className: 'invisible' };
}

export function Intro() {
  const { dispatch } = useStore();
  const reduced = usePrefersReducedMotion();
  const iconRef = useRef<HTMLSpanElement>(null);
  // opening (lens metaphor) → arrived (wordmark slides out of the lens) → done (hero + promises)
  const [phase, setPhase] = useState<'opening' | 'arrived' | 'done'>(reduced ? 'done' : 'opening');
  const done = phase === 'done';
  const r = (delay: number) => rise(done, delay);

  return (
    <div className="flex min-h-screen flex-col pb-12">
      {phase !== 'done' && (
        <LensOpening targetRef={iconRef} onArrive={() => setPhase((p) => (p === 'opening' ? 'arrived' : p))} onDone={() => setPhase('done')} />
      )}
      <div className="px-4 pt-8 text-center">
        <Logo
          iconRef={iconRef}
          ripple={phase !== 'opening' && !reduced}
          wordmarkClassName={`transition-all duration-500 ease-out ${phase === 'opening' ? '-translate-x-4 opacity-0' : 'translate-x-0 opacity-100'}`}
        />
      </div>

      {/* The band: one bold, centered message and one action. */}
      <section
        style={r(80).style}
        className={`mt-8 border-y-2 border-ink bg-accent-soft px-4 pb-32 pt-14 ${r(80).className}`}
        aria-labelledby="hero-title"
      >
        <div className="mx-auto max-w-4xl text-center">
          <h1 id="hero-title" className="text-balance font-display text-4xl uppercase leading-[1.05] tracking-tight sm:text-6xl lg:text-7xl">
            Tailor your resume{' '}
            <span className="box-decoration-clone bg-[linear-gradient(transparent_58%,theme(colors.accent.DEFAULT)_58%,theme(colors.accent.DEFAULT)_92%,transparent_92%)] px-1">
              without making things up.
            </span>
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg text-slate-700">
            See which requirements your resume already proves, and why every edit is suggested. You decide on each change.
          </p>
          <ul className="mt-6 flex flex-wrap justify-center gap-2" aria-label="What ResumeLens promises">
            {PROMISES.map((p) => (
              <li key={p} className="rounded-full border-2 border-ink bg-paper px-3 py-1 text-sm font-bold">
                <span aria-hidden className="text-accent-strong">✓</span> {p}
              </li>
            ))}
          </ul>
          <div className="mt-8 flex flex-col items-center gap-2">
            {/* The one action on the page: the darkest, strongest element in the band. */}
            <button
              className={`inline-flex items-center gap-2 bg-ink px-9 py-4 text-lg font-bold text-paper ${PRESSABLE}`}
              onClick={() => dispatch({ type: 'goStep', step: 'welcome' })}
            >
              Get started →
            </button>
            <p className="text-xs text-slate-600">About 3 minutes to set up. This demo uses sample data. Refreshing clears your changes.</p>
          </div>
        </div>
      </section>

      {/* A wide still of the product, overlapping the band. */}
      <div style={r(260).style} className={`-mt-20 px-4 ${r(260).className}`}>
        <Snapshot />
      </div>

      <div style={r(400).style} className={`mt-10 text-center ${r(400).className}`}>
        <button className="text-xs font-bold underline decoration-2 underline-offset-2 hover:text-accent-strong" onClick={() => dispatch({ type: 'returningUser' })}>
          Demo: skip setup and open as a returning user →
        </button>
      </div>
    </div>
  );
}

/** A still frame of the product on the demo data: matched, improved with your approval, and a gap left as a gap. */
const SNAP_REQS = [
  { label: 'Writing automated tests', type: 'Required', state: 'on' as const },
  { label: 'CI/CD (we use GitLab CI)', type: 'Nice to have', state: 'on' as const, edited: true },
  { label: 'Kubernetes', type: 'Nice to have', state: 'none' as const },
];

function Snapshot() {
  return (
    <figure className="mx-auto max-w-4xl">
      <p className="sr-only">
        Example from the sample Lumen Labs posting: automated tests are already on the resume. CI/CD was shown as GitHub Actions, so ResumeLens suggested
        clearer wording based on the ClubHub project, and the user accepted it. Kubernetes has no evidence yet, and ResumeLens does not write it in.
      </p>
      {/* No hard shadow (reserved for pressable things), no pointer events, an "Example" tab: it reads as a picture. */}
      <span className="mb-3 ml-1 inline-block rounded-md border-2 border-ink bg-paper px-2 py-0.5 text-[11px] font-bold uppercase tracking-widest text-slate-600">
        Example
      </span>
      <Card className="pointer-events-none select-none overflow-hidden opacity-95" aria-hidden>
        <div className="flex items-center justify-between border-b-2 border-ink bg-paper px-4 py-2 text-xs">
          <span className="font-bold uppercase tracking-wide">Evidence map</span>
          <span className="font-medium text-slate-500">Lumen Labs · Software Engineering Intern</span>
        </div>
        <div className="grid md:grid-cols-[1fr_1.2fr]">
          <ul className="space-y-2 border-b-2 border-ink bg-cream p-4 md:border-b-0 md:border-r-2">
            {SNAP_REQS.map((r) => (
              <li
                key={r.label}
                className={`rounded-lg border-2 p-2.5 ${
                  r.edited ? 'border-ink bg-paper' : r.state === 'none' ? 'border-dashed border-ink/60' : 'border-ink bg-paper'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 text-sm font-bold">
                    {r.label}
                    <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-500">{r.type}</span>
                  </span>
                  <span className="shrink-0 whitespace-nowrap">
                    <EvidenceBadge state={r.state} />
                  </span>
                </div>
                {r.state === 'none' && <p className="mt-1 text-xs text-slate-600">Not on your resume, so we don’t add it. You get options instead.</p>}
              </li>
            ))}
          </ul>
          <div className="space-y-2.5 bg-paper p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold uppercase tracking-wide">Suggested edit · CI/CD</span>
              <span className="flex items-center gap-1.5 text-slate-600">
                From your fact <Chip>P1 · ClubHub</Chip>
              </span>
            </div>
            <p className="text-slate-500 line-through decoration-2">Set up GitHub Actions workflow to run tests on every push</p>
            <p className="rounded-md bg-accent-soft px-1.5 py-1 font-medium">Set up a CI pipeline (GitHub Actions) that runs the test suite on every push</p>
            <p className="text-xs text-slate-600">
              <strong>Why:</strong> the posting says “CI/CD.” GitHub Actions does the same job as GitLab CI, so you don’t need to name GitLab.
            </p>
            <p className="text-xs font-bold text-slate-700">✓ You accepted this edit</p>
          </div>
        </div>
      </Card>
      <figcaption className="mt-3 text-center text-xs text-slate-500">Example only, using the sample Lumen Labs posting.</figcaption>
    </figure>
  );
}
