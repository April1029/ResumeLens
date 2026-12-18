import { useCallback, useState } from 'react';
import { useStore } from '../state/store';
import type { Version } from '../types';
import { Button, Chip, Modal } from '../components/ui';
import { ResumePaper } from '../components/ResumePaper';
import { ExportMenu } from '../components/ExportMenu';

const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function describe(v: Version): string {
  if (v.kind === 'master') return 'Your uploaded resume · never changed by tailoring';
  const parts = [v.note, v.savedAt && `saved ${dateFmt.format(new Date(v.savedAt))}`, v.changes !== undefined && `${v.changes} change${v.changes === 1 ? '' : 's'}`];
  return parts.filter(Boolean).join(' · ');
}

/** Profile: your Master and every tailored copy. Start every new job from here. */
export function Profile() {
  const { state, dispatch } = useStore();
  const [viewing, setViewing] = useState<Version | null>(null);
  const closeView = useCallback(() => setViewing(null), []);

  // Newest tailored copy first, the Master last.
  const copies = state.versions.filter((v) => v.kind !== 'master').reverse();
  const masters = state.versions.filter((v) => v.kind === 'master');
  const newest = copies.find((v) => v.kind === 'job');
  const saved = state.justSaved ? state.versions.find((v) => v.id === state.justSaved) : null;

  const startTailoring = () => {
    if (state.session) dispatch({ type: 'endSession' });
    dispatch({ type: 'go', view: 'tailor' });
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      {saved && (
        <p role="status" className="mb-8 rounded-xl border-2 border-ink bg-found-soft px-4 py-3 font-bold">
          Saved “{saved.name}” to your resumes.
        </p>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Your resumes</h1>
          <p className="mt-1 text-slate-600">Your Master and every copy you’ve tailored. Start a new one for each job.</p>
        </div>
        <Button variant="primary" onClick={startTailoring}>New tailoring</Button>
      </div>

      <ul className="mt-6 space-y-3">
        {[...copies, ...masters].map((v) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-ink bg-paper px-5 py-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-lg font-medium">
                {v.name}
                {v.isDefault && <Chip>Default</Chip>}
                {v.id === newest?.id && <Chip className="bg-accent-soft">New</Chip>}
              </div>
              <p className="text-sm text-slate-600">{describe(v)}</p>
            </div>
            <div className="flex items-center gap-3">
              {v.kind === 'master' && (
                <button className="text-sm font-bold underline decoration-2 underline-offset-2 hover:text-accent-strong" onClick={() => dispatch({ type: 'go', view: 'facts' })}>
                  Edit facts
                </button>
              )}
              <Button onClick={() => setViewing(v)}>View</Button>
              <ExportMenu doc={v.doc} name={v.name} />
            </div>
          </li>
        ))}
      </ul>

      {viewing && (
        <Modal title={viewing.name} onClose={closeView} wide>
          <ResumePaper doc={viewing.doc} showChanges={false} />
        </Modal>
      )}
    </div>
  );
}
