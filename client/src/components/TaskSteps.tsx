import type { ReactNode } from 'react';

export interface TaskStep {
  /** Shown while the step runs, e.g. "Reading your resume". */
  label: string;
  /** Replaces the label when the step finishes. */
  done?: ReactNode;
  status: 'waiting' | 'running' | 'done';
}

/**
 * Progress for real server calls: same look as LiveLog, but each step moves when the work actually does.
 * Waiting steps are hidden so the list only grows.
 */
export function TaskSteps({ steps }: { steps: TaskStep[] }) {
  return (
    <ol className="space-y-3" aria-live="polite">
      {steps
        .filter((s) => s.status !== 'waiting')
        .map((s) => {
          const finished = s.status === 'done';
          return (
            <li key={s.label} className="animate-[logIn_220ms_ease-out]">
              <div className="flex items-center gap-3 text-sm">
                <span
                  aria-hidden
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 border-ink text-xs font-bold ${finished ? 'bg-accent' : 'bg-paper'}`}
                >
                  {finished ? '✓' : <span className="h-3 w-3 animate-spin rounded-full border-2 border-accent-strong border-t-transparent" />}
                </span>
                <span className={finished ? 'font-medium text-ink' : 'font-bold text-ink'}>{finished ? (s.done ?? s.label) : `${s.label}…`}</span>
              </div>
            </li>
          );
        })}
    </ol>
  );
}

export function ErrorBox({ message, children }: { message: string; children?: ReactNode }) {
  return (
    <div role="alert" className="rounded-xl border-2 border-ink bg-accent-soft p-4 text-sm">
      <p className="font-bold">Something went wrong</p>
      <p className="mt-1">{message}</p>
      {children && <div className="mt-3 flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}
