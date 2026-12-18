// Server-enforced rules from docs/api-contract.md "Ground rules". Deterministic: no model involved.
import type { Fact, Gap, PostingRequirement, Requirement, ResumeDoc, Suggestion, Trim } from '../../shared/types';
import type { ClaimWarning } from './schemas';

export const STRONG_WORDS = ['led', 'lead', 'leading', 'leader', 'spearheaded', 'managed', 'architected', 'headed', 'directed', 'founded', 'expert', 'senior'];
export const SCALE_WORDS = ['hundreds', 'thousands', 'millions', 'dozens'];
const NEGATED_LEAD = /\b(not|never|wasn['’]t|was not|n['’]t)\b[^.;]{0,30}\b(lead|led|leader|leading)\b/i;

const tokens = (s: string) => s.toLowerCase().match(/[a-z’']+/g) ?? [];
const factText = (facts: Fact[]) => facts.flatMap((f) => [f.title, f.meta ?? '', ...f.details]).join(' ');

/**
 * Deterministic claim check. Flags strong verbs, scale words and numbers that the cited facts do not support.
 * A fact that says "not the team lead" does NOT support "led"/"lead".
 */
export function checkClaims(text: string, sources: Fact[]): ClaimWarning[] {
  const ft = factText(sources);
  const factTokens = new Set(tokens(ft));
  const negatedLead = NEGATED_LEAD.test(ft);
  const out: ClaimWarning[] = [];
  const seen = new Set<string>();
  for (const w of tokens(text)) {
    if (seen.has(w)) continue;
    seen.add(w);
    const leadWord = ['led', 'lead', 'leading', 'leader'].includes(w);
    if (STRONG_WORDS.includes(w) && (!factTokens.has(w) || (leadWord && negatedLead))) {
      out.push({ kind: 'stronger', span: w, message: `“${w}” is stronger than your facts.` });
    }
    if (SCALE_WORDS.includes(w) && !factTokens.has(w)) {
      out.push({ kind: 'unsupported', span: w, message: `“${w}” isn’t supported by a number in your facts.` });
    }
  }
  const factNumbers = new Set((ft.match(/\d[\d,.]*/g) ?? []).map(normNum));
  // "worked with 3 other students" supports "team of 4" (the user is the extra person).
  for (const m of ft.matchAll(/\b(\d+)\s+other\b/gi)) factNumbers.add(String(Number(m[1]) + 1));
  for (const n of new Set(text.match(/\d[\d,.]*%?/g) ?? [])) {
    if (!factNumbers.has(normNum(n))) out.push({ kind: 'unsupported', span: n, message: `The number “${n}” doesn’t appear in your facts.` });
  }
  return out;
}
const normNum = (n: string) => n.replace(/[%,]/g, '').replace(/\.$/, '');

/** Remove `[placeholders]` before running claim checks on them. */
export const stripPlaceholders = (t: string) => t.replace(/\[[^\]]+\]/g, '');

export type DocIndex = { bullets: Set<string>; entries: Set<string> };
export function indexDoc(doc: ResumeDoc): DocIndex {
  const bullets = new Set<string>();
  const entries = new Set<string>();
  for (const s of doc.sections) for (const e of s.entries) {
    entries.add(e.id);
    for (const b of e.bullets) bullets.add(b.id);
  }
  return { bullets, entries };
}

export function bulletText(doc: ResumeDoc, bulletId: string): string | undefined {
  for (const s of doc.sections) for (const e of s.entries) for (const b of e.bullets) if (b.id === bulletId) return b.text;
}

/**
 * Rules 1, 4, 5 for one suggestion. Returns the (possibly fixed) suggestion, or a reason it was dropped.
 * - sources must exist (rule 1); op targets and reqIds must exist (rule 5)
 * - `current` is overwritten with the real bullet text so the diff is always honest
 * - detail suggestions need a claimCheck question; swap needs fromBank
 * - a flag is added whenever the deterministic check finds something, whatever the model said (rule 4)
 */
export function sanitizeSuggestion(
  s: Suggestion,
  ctx: { facts: Fact[]; doc: ResumeDoc; reqIds: Set<string> },
): { ok: true; suggestion: Suggestion; notes: string[] } | { ok: false; reason: string } {
  const notes: string[] = [];
  const factById = new Map(ctx.facts.map((f) => [f.id, f]));
  const idx = indexDoc(ctx.doc);

  if (!s.sources.length) return { ok: false, reason: `${s.id}: no sources` };
  const missing = s.sources.filter((id) => !factById.has(id));
  if (missing.length) return { ok: false, reason: `${s.id}: unknown fact ${missing.join(', ')}` };
  if (!s.reqIds.length || s.reqIds.some((r) => !ctx.reqIds.has(r))) return { ok: false, reason: `${s.id}: unknown requirement` };

  const out: Suggestion = { ...s };
  if (s.op.kind === 'replace') {
    if (!idx.bullets.has(s.op.bulletId)) return { ok: false, reason: `${s.id}: bullet ${s.op.bulletId} not in doc` };
    const real = bulletText(ctx.doc, s.op.bulletId)!;
    if (real !== s.current) notes.push(`${s.id}: current text replaced with the real bullet`);
    out.current = real;
  } else if (s.op.kind === 'add') {
    if (!idx.entries.has(s.op.entryId)) return { ok: false, reason: `${s.id}: entry ${s.op.entryId} not in doc` };
  } else {
    if (!idx.entries.has(s.op.removeEntryId)) return { ok: false, reason: `${s.id}: entry ${s.op.removeEntryId} not in doc` };
    if (!factById.has(s.op.factId)) return { ok: false, reason: `${s.id}: swap fact ${s.op.factId} unknown` };
    out.fromBank = true;
  }
  if (out.kind === 'wording') delete out.claimCheck;

  const sources = s.sources.map((id) => factById.get(id)!);
  const warnings = checkClaims(stripPlaceholders(out.suggested), sources);
  if (warnings.length && !out.flag) {
    const w = warnings[0];
    out.flag = {
      kind: w.kind === 'stronger' ? 'stronger' : 'unsupported',
      message: warnings.map((x) => x.message).join(' '),
      saferText: out.current,
    };
    notes.push(`${s.id}: flag added by server (${w.span})`);
  }
  if (out.flag) {
    const bad = checkClaims(stripPlaceholders(out.flag.saferText), sources);
    if (bad.length) {
      notes.push(`${s.id}: saferText failed the claim check, falling back to current text`);
      out.flag = { ...out.flag, saferText: out.current };
    }
  }
  // Same rule as the UI (SuggestionCard `needsCheck`): a detail line needs a yes/no question unless a flag or a [placeholder] already makes the user act.
  if (out.kind === 'detail' && !out.claimCheck?.trim() && !out.flag && !/\[[^\]]+\]/.test(out.suggested)) {
    return { ok: false, reason: `${s.id}: detail suggestion without claimCheck` };
  }
  return { ok: true, suggestion: out, notes };
}

/** Requirements the server computes `resolvedBy` for: suggestions that target a requirement and are not flagged away. */
export function toRequirements(
  model: Omit<Requirement, 'resolvedBy' | 'needs' | 'fallback' | 'unlockedBy'>[],
  suggestions: Suggestion[],
  facts: Fact[],
): { reqs: Requirement[]; notes: string[] } {
  const factIds = new Set(facts.map((f) => f.id));
  const notes: string[] = [];
  const reqs = model.map((r) => {
    const evidence = r.evidence.filter((id) => factIds.has(id));
    if (evidence.length !== r.evidence.length) notes.push(`${r.id}: dropped unknown evidence ids`);
    // Evidence states that claim support must have it.
    let base = r.base;
    if ((base === 'on' || base === 'clearer' || base === 'bank') && evidence.length === 0) {
      notes.push(`${r.id}: ${base} without evidence, set to none`);
      base = 'none';
    }
    return { ...r, base, evidence, resolvedBy: suggestions.filter((s) => s.reqIds.includes(r.id) && base !== 'on').map((s) => s.id) } as Requirement;
  });
  return { reqs, notes };
}

/** Rule 5 for gaps and trims, plus the contract limits. */
export function sanitizeGapsAndTrims(gaps: Gap[], trims: Trim[], reqs: Requirement[], doc: ResumeDoc) {
  const need = new Set(reqs.filter((r) => r.base === 'bank' || r.base === 'none').map((r) => r.id));
  const idx = indexDoc(doc);
  const seen = new Set<string>();
  return {
    gaps: gaps.filter((g) => need.has(g.reqId) && !seen.has(g.reqId) && seen.add(g.reqId)),
    trims: trims.filter((t) => idx.bullets.has(t.bulletId)).slice(0, 8),
  };
}

export const LIMITS = { requirements: 12, suggestions: 14 } as const;

type ModelReq = Omit<Requirement, 'resolvedBy' | 'needs' | 'fallback' | 'unlockedBy'>;

/** extract-requirements output: drop empty and duplicate items, cap at the limit, renumber R1..Rn in order. */
export function tidyExtractedRequirements(reqs: PostingRequirement[]): PostingRequirement[] {
  const seen = new Set<string>();
  return reqs
    .map((r) => ({ ...r, text: r.text.replace(/^\s*[-•*]\s*/, '').trim(), short: r.short.trim() }))
    .filter((r) => r.text && !seen.has(norm(r.text)) && seen.add(norm(r.text)))
    .slice(0, LIMITS.requirements)
    .map((r, i) => ({ id: `R${i + 1}`, text: r.text, short: r.short || r.text.split(/\s+/).slice(0, 3).join(' '), type: r.type }));
}

/**
 * The user confirmed the requirement list before analysis. Keep exactly that list, in that order, with the
 * user's text and type: drop anything the model added, and mark anything it skipped as not checked.
 */
export function mergeConfirmed(model: ModelReq[], confirmed: PostingRequirement[]): { reqs: ModelReq[]; notes: string[] } {
  const notes: string[] = [];
  const ids = new Set(confirmed.map((c) => c.id));
  for (const m of model) if (!ids.has(m.id)) notes.push(`${m.id}: not in the confirmed list, dropped`);
  const reqs = confirmed.map((c) => {
    const m = model.find((x) => x.id === c.id);
    if (!m) {
      notes.push(`${c.id}: model skipped it, marked not checked`);
      return { ...c, base: 'none' as const, evidence: [], note: 'Not checked this time. Compare again to check it.' };
    }
    return { ...m, id: c.id, text: c.text, short: c.short, type: c.type };
  });
  return { reqs, notes };
}

/** Next unused id like S-3 / P1.f given taken ids. */
export function nextId(taken: Iterable<string>, prefix: string): string {
  const t = new Set(taken);
  let n = 1;
  while (t.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}
export function nextChildId(parentId: string, taken: Iterable<string>): string {
  const t = new Set(taken);
  for (const c of 'abcdefghijklmnopqrstuvwxyz') if (!t.has(`${parentId}.${c}`)) return `${parentId}.${c}`;
  return `${parentId}.${Date.now()}`;
}

/** Normalize for "verbatim" comparisons. */
export const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();

/**
 * Repair a common parse mistake: a plain-list section (Activities, Skills) returned as one entry per line with no bullets.
 * The UI edits and applies suggestions per bullet, so fold them into one untitled entry whose bullets are those lines.
 * Only applies when EVERY entry in the section has zero bullets, so real jobs/projects are never touched.
 */
export function foldBulletlessEntries(doc: ResumeDoc): { doc: ResumeDoc; folded: string[] } {
  const folded: string[] = [];
  const sections = doc.sections.map((s) => {
    if (!s.entries.length || s.entries.some((e) => e.bullets.length || !e.title.trim())) return s;
    folded.push(s.title);
    return { ...s, entries: [{ id: `${s.id}-list`, title: '', bullets: s.entries.map((e) => ({ id: e.id, text: e.title, factId: e.factId })) }] };
  });
  return { doc: { ...doc, sections }, folded };
}

const MARKER = /^\s*[-•*–—]\s+/;
export const stripMarker = (t: string) => t.replace(MARKER, '').trim();

/**
 * Deterministic cleanup of parsed bullets: remove list markers ("- "), and drop a bullet that is only a
 * fragment of a sibling bullet in the same entry (e.g. "Data Structures" next to "GPA 3.7. Coursework: Data Structures, ...").
 * No content is lost: the fragment's words are still in the sibling.
 */
export function cleanBullets(doc: ResumeDoc): ResumeDoc {
  return {
    ...doc,
    sections: doc.sections.map((s) => ({
      ...s,
      entries: s.entries.map((e) => {
        const bullets = e.bullets.map((b) => ({ ...b, text: stripMarker(b.text) }));
        const kept = bullets.filter((b, i) => !bullets.some((o, j) => j !== i && o.text.length > b.text.length && norm(o.text).includes(norm(b.text))));
        return { ...e, bullets: kept };
      }),
    })),
  };
}

/** Whole resume lines (markers stripped), normalized: a bullet must equal one of these to count as verbatim. */
export const resumeLines = (text: string) => new Set(text.split(/\r?\n/).map((l) => norm(stripMarker(l))).filter(Boolean));

const NUM = /\d[\d,.]*/g;
export const hasPlaceholder = (t: string) => /\[[^\]]+\]/.test(t);

/**
 * A user fact is only valid if it restates the user's own words: no [placeholders], and every digit string
 * in its text appears in what the user wrote ("30" ok, "about 200" ok for "~200", but "50" is not).
 */
export function factRestatesUser(fact: { title: string; details: string[] }, userText: string): string | null {
  const all = [fact.title, ...fact.details];
  if (all.some(hasPlaceholder)) return 'contains a placeholder';
  const said = new Set((userText.match(NUM) ?? []).map((n) => n.replace(/[,.]$/, '').replace(/,/g, '')));
  for (const n of all.join(' ').match(NUM) ?? []) {
    if (!said.has(n.replace(/[,.]$/, '').replace(/,/g, ''))) return `number ${n} was not said by the user`;
  }
  return null;
}
