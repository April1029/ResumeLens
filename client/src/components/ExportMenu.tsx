import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import type { ResumeDoc } from '../types';
import { exportDocx, exportPdf } from '../lib/export';
import { Button } from './ui';

/** "Export" opens a small menu: download a PDF or a Word file. */
export function ExportMenu({ doc, name }: { doc: ResumeDoc; name: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { pdf, docx } = useExport(doc, name);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', away);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', away);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <Button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu">
        Export
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-2 w-44 overflow-hidden rounded-xl border-2 border-ink bg-paper">
          <button
            role="menuitem"
            className="block w-full px-4 py-2.5 text-left text-sm font-bold hover:bg-accent-soft"
            onClick={() => {
              setOpen(false);
              void pdf();
            }}
          >
            PDF
          </button>
          <button
            role="menuitem"
            className="block w-full border-t border-ink px-4 py-2.5 text-left text-sm font-bold hover:bg-accent-soft"
            onClick={() => {
              setOpen(false);
              void docx();
            }}
          >
            Word (.docx)
          </button>
        </div>
      )}
    </div>
  );
}

/** Export actions with a friendly message if the Word file can't be built. */
function useExport(doc: ResumeDoc, name: string) {
  const { dispatch } = useStore();
  return {
    pdf: async () => {
      try {
        await exportPdf(doc, name);
      } catch {
        dispatch({ type: 'toast', text: 'Couldn’t make the PDF. Try again, or export a Word file.' });
      }
    },
    docx: async () => {
      try {
        await exportDocx(doc, name);
      } catch {
        dispatch({ type: 'toast', text: 'Couldn’t make the Word file. Try again, or export a PDF.' });
      }
    },
  };
}

/** The two export buttons side by side, for the summary page. */
export function ExportButtons({ doc, name }: { doc: ResumeDoc; name: string }) {
  const { pdf, docx } = useExport(doc, name);
  return (
    <div className="grid grid-cols-2 gap-2">
      <Button onClick={() => void pdf()}>Export PDF</Button>
      <Button onClick={() => void docx()}>Export DOCX</Button>
    </div>
  );
}
