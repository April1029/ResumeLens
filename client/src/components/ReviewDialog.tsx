import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from './ui';

export function ReviewDialog({ title, close, children, wide }: {
  title: string; close: () => void; children: ReactNode; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={close}
      className={`m-auto w-[94vw] max-h-[88vh] overflow-auto rounded-xl border-2 border-ink bg-cream text-ink backdrop:bg-ink/40 ${wide ? 'max-w-3xl' : 'max-w-lg'}`}>
      <div className="sticky top-0 z-10 flex items-center justify-between border-b-2 border-ink bg-accent-soft px-4 py-3">
        <h2 className="font-display text-base">{title}</h2>
        <Button size="sm" aria-label="Close" onClick={close}>✕</Button>
      </div>
      <div className="space-y-3 p-4 text-sm">{children}</div>
    </dialog>
  );
}
