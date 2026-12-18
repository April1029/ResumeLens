const SETUP_STEPS = ['Upload', 'Check facts', 'Job posting'];

/**
 * The setup progress: Upload, Check facts, Job posting. Done steps show a check and, with `onStep`, are links back to that step.
 * `reachable` also links steps after the current one that were already visited (e.g. Check facts after going back to Upload).
 */
export function Stepper({
  current,
  steps = SETUP_STEPS,
  className = 'mb-8 justify-center',
  onStep,
  reachable = current,
}: {
  current: number;
  steps?: string[];
  className?: string;
  onStep?: (i: number) => void;
  reachable?: number;
}) {
  return (
    <ol className={`flex flex-wrap items-center gap-2 text-xs ${className}`} aria-label="Setup progress">
      {steps.map((s, i) => {
        const done = i < current;
        const link = !!onStep && i !== current && i <= Math.max(reachable, current);
        return (
          <li key={s} className="flex items-center gap-2" aria-current={i === current ? 'step' : undefined}>
            <span
              className={`flex h-7 w-7 items-center justify-center border-2 border-ink font-bold ${
                done ? 'bg-ink text-paper' : i === current ? 'bg-accent' : 'bg-paper text-slate-500'
              }`}
            >
              {done ? '✓' : i + 1}
            </span>
            {link ? (
              <button className="font-medium text-ink underline underline-offset-2 hover:text-accent-strong" onClick={() => onStep(i)}>
                {s}
              </button>
            ) : (
              <span className={i === current ? 'font-bold' : 'font-medium text-slate-600'}>{s}</span>
            )}
            {i < steps.length - 1 && <span className="mx-1 h-0.5 w-6 bg-ink" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}
