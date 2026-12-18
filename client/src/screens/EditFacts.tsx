import { useCallback, useState } from 'react';
import { useStore } from '../state/store';
import type { Fact, FactCategory } from '../types';
import { Button, Card, Modal } from '../components/ui';
import { FactEditor, FactSummary } from '../components/FactGroups';
import { FACT_GROUPS, skillChips } from '../lib/facts';

/**
 * Edit facts, opened from the Master row in Profile. Changes stay in a draft until "Save facts";
 * leaving with Back asks first when anything changed.
 */
export function EditFacts() {
  const { state, dispatch } = useStore();
  const [draft, setDraft] = useState<Fact[]>(state.facts);
  const [editing, setEditing] = useState<FactCategory | null>(null);
  const [adding, setAdding] = useState(false);
  const closeAdd = useCallback(() => setAdding(false), []);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const changed = JSON.stringify(draft) !== JSON.stringify(state.facts);
  const toProfile = () => dispatch({ type: 'go', view: 'profile' });
  const back = () => (changed ? setConfirmLeave(true) : toProfile());

  const save = () => {
    // Drop blank detail lines left from editing.
    dispatch({ type: 'setFacts', facts: draft.map((f) => ({ ...f, title: f.title.trim(), details: f.details.map((d) => d.trim()).filter(Boolean) })) });
    dispatch({ type: 'go', view: 'profile' });
    dispatch({ type: 'toast', text: 'Facts saved. They apply to your next tailoring.' });
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <button className="text-sm font-bold underline decoration-2 underline-offset-2 hover:text-accent-strong" onClick={back}>
        Back to Profile
      </button>
      <h1 className="mt-6 text-3xl font-semibold tracking-tight">Your facts</h1>
      <p className="mt-2 text-slate-600">
        Every suggestion is checked against these facts. Fixes apply to your next tailoring; copies you already saved stay as they are.
      </p>

      <div className="mt-6 space-y-3">
        {FACT_GROUPS.map(({ cat, label }) => {
          const facts = draft.filter((f) => f.category === cat);
          if (!facts.length) return null;
          return (
            <Card key={cat} className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">
                  {label} <span className="text-sm font-normal text-slate-500">· {cat === 'skill' ? skillChips(facts).length : facts.filter((f) => !f.parentId).length}</span>
                </h2>
                <Button size="sm" onClick={() => setEditing(editing === cat ? null : cat)} aria-expanded={editing === cat}>
                  {editing === cat ? 'Done' : 'Edit'}
                </Button>
              </div>
              {editing === cat ? (
                <div className="mt-3 space-y-3">
                  {facts.map((f) => (
                    <FactEditor key={f.id} fact={f} onChange={(fact) => setDraft((d) => d.map((x) => (x.id === fact.id ? fact : x)))} />
                  ))}
                </div>
              ) : (
                <FactSummary cat={cat} facts={facts} />
              )}
            </Card>
          );
        })}
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button onClick={back}>← Back</Button>
        <Button onClick={() => setAdding(true)}>Add a fact</Button>
        <Button className="ml-auto" variant="primary" onClick={save}>Save facts</Button>
      </div>

      {confirmLeave && (
        <Modal title="Discard your changes?" onClose={() => setConfirmLeave(false)}>
          <p className="text-sm text-slate-700">Your edits to these facts haven’t been saved.</p>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button onClick={() => setConfirmLeave(false)}>Keep editing</Button>
            <Button variant="primary" onClick={toProfile}>Discard changes</Button>
          </div>
        </Modal>
      )}

      {adding && <AddFactModal facts={draft} onAdd={(f) => setDraft((d) => [...d, f])} onClose={closeAdd} />}
    </div>
  );
}

const PREFIX: Record<FactCategory, string> = { education: 'C', experience: 'E', project: 'P', activity: 'A', skill: 'K' };

function AddFactModal({ facts, onAdd, onClose }: { facts: Fact[]; onAdd: (f: Fact) => void; onClose: () => void }) {
  const [category, setCategory] = useState<FactCategory>('project');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');

  const add = () => {
    const ids = new Set(facts.map((f) => f.id));
    let n = 1;
    while (ids.has(`U-${PREFIX[category]}${n}`)) n++;
    onAdd({
      id: `U-${PREFIX[category]}${n}`,
      category,
      title: title.trim(),
      details: details.split('\n').map((d) => d.trim()).filter(Boolean),
      origin: 'user',
    });
    onClose();
  };

  return (
    <Modal title="Add a fact" onClose={onClose}>
      <div className="space-y-3">
        <label className="block text-sm font-medium">
          Category
          <select className="mt-1 w-full rounded-lg border border-ink bg-paper px-3 py-2 text-sm font-normal" value={category} onChange={(e) => setCategory(e.target.value as FactCategory)}>
            {FACT_GROUPS.map((g) => (
              <option key={g.cat} value={g.cat}>{g.label}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium">
          Title
          <input className="mt-1 w-full rounded-lg border border-ink px-3 py-2 text-sm font-normal" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Built the RSVP API" />
        </label>
        <label className="block text-sm font-medium">
          Details <span className="font-normal text-slate-400">(one per line, as specific as you can)</span>
          <textarea className="mt-1 h-24 w-full rounded-lg border border-ink p-2 text-sm font-normal" value={details} onChange={(e) => setDetails(e.target.value)} />
        </label>
        <p className="text-xs text-slate-500">Only add things you could explain in an interview. Suggestions will treat this as true.</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!title.trim()} onClick={add}>Add fact</Button>
        </div>
      </div>
    </Modal>
  );
}
