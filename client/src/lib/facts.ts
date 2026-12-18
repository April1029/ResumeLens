import type { Fact, FactCategory } from '../types';

export const FACT_GROUPS: { cat: FactCategory; label: string }[] = [
  { cat: 'education', label: 'Education' },
  { cat: 'experience', label: 'Experience' },
  { cat: 'project', label: 'Projects' },
  { cat: 'activity', label: 'Activities' },
  { cat: 'skill', label: 'Skills' },
];


export const skillChips = (facts: Fact[]) => facts.flatMap((f) => f.title.replace(/^[^:]+:\s*/, '').split(',').map((s) => s.trim()));
