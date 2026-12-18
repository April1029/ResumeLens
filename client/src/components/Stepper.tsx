const SETUP_STEPS = ['Upload', 'Check facts', 'Job posting'];

/** The setup progress: Upload, Check facts, Job posting. Done steps show a check. */
export function Stepper({ current, steps = SETUP_STEPS, className = 'mb-8 justify-center' }: { current: number; steps?: string[]; className?: string }) {
  return (
    <ol className={`flex flex-wrap items-center gap-2 text-xs ${className}`} aria-label="Setup progress">
      {steps.map((s, i) => (
        <li key={s} className="flex items-center gap-2" aria-current={i === current ? 'step' : undefined}>
          <span
            className={`flex h-7 w-7 items-center justify-center border-2 border-ink font-bold ${
              i < current ? 'bg-ink text-paper' : i === current ? 'bg-accent' : 'bg-paper text-slate-500'
            }`}
          >
            {i < current ? '✓' : i + 1}
          </span>
          <span className={i === current ? 'font-bold' : 'font-medium text-slate-600'}>{s}</span>
          {i < steps.length - 1 && <span className="mx-1 h-0.5 w-6 bg-ink" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

