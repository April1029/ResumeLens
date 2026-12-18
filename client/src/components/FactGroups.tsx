import { Chip } from './ui';
import type { Fact, FactCategory } from '../types';
import { skillChips } from '../lib/facts';

export function FactSummary({ cat, facts }: { cat: FactCategory; facts: Fact[] }) {
  if (cat === 'skill')
    return (
      <div className="mt-3 flex flex-wrap gap-1.5">
        {skillChips(facts).map((s) => (
          <Chip key={s}>{s}</Chip>
        ))}
      </div>
    );
  const top = facts.filter((f) => !f.parentId);
  return (
    <ul className="mt-3 space-y-2">
      {top.map((f) => {
        const kids = facts.filter((k) => k.parentId === f.id);
        return (
          <li key={f.id} className="text-sm">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-medium">{f.title}</span>
              {f.meta && <span className="text-xs text-slate-500">{f.meta}</span>}
              {f.details.length > 0 && <span className="text-xs text-slate-400">· {f.details.length} details</span>}
            </div>
            {kids.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1.5">
                {kids.map((k) => (
                  <Chip key={k.id}>{k.title.replace('Course: ', '')}</Chip>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function FactEditor({ fact, onChange }: { fact: Fact; onChange: (f: Fact) => void }) {
  return (
    <div className="rounded-lg border border-ink p-3">
      <label className="block text-xs font-medium text-slate-500">
        Title
        <input
          className="mt-1 w-full rounded-md border border-ink px-2 py-1.5 text-sm text-slate-900"
          value={fact.title}
          onChange={(e) => onChange({ ...fact, title: e.target.value })}
        />
      </label>
      {fact.category !== 'skill' && fact.category !== 'activity' && !fact.parentId && (
        <label className="mt-2 block text-xs font-medium text-slate-500">
          Details (one per line)
          <textarea
            className="mt-1 h-24 w-full rounded-md border border-ink px-2 py-1.5 text-sm text-slate-900"
            value={fact.details.join('\n')}
            onChange={(e) => onChange({ ...fact, details: e.target.value.split('\n') })}
          />
        </label>
      )}
    </div>
  );
}

