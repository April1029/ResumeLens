// Server-enforced rules from docs/api-contract.md "Ground rules". Deterministic: no model involved.
import type { Fact, Gap, PostingRequirement, Requirement, ResumeDoc, Suggestion, SuggestionOp, Trim } from '../../shared/types';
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

const NUMBER_RE = /\d[\d,.]*\+?%?/g;
const PLACEHOLDER_RE = /\[[^\]]+\]/g;

/**
 * The model sometimes writes [number] where the bullet or the cited facts already state the number
 * ("reduced load time by 25%" -> "reduced load time by [number]"). Put the known number back, but only
 * when the context agrees: the word right before or right after the placeholder matches the word around
 * that number in the source, and exactly one number fits. "Worked with 3 other students" must not fill
 * "covering [number] endpoints". Years are never used.
 */
export function restoreKnownNumbers(text: string, current: string, sources: Fact[]): string {
  if (!PLACEHOLDER_RE.test(text)) return text;
  PLACEHOLDER_RE.lastIndex = 0;
  const word = (s: string | undefined) => (s ?? '').toLowerCase().replace(/[^a-z’']/g, '');
  type Known = { n: string; before: string; after: string };
  const known: Known[] = [];
  // Titles and details only: meta holds dates ("Fall 2025").
  for (const src of [current, ...sources.flatMap((f) => [f.title, ...f.details])]) {
    for (const m of src.matchAll(/(?:([A-Za-z’']+)\s+)?(?:about\s+|~)?(\d[\d,.]*\+?%?)(?:\s+([A-Za-z’']+))?/g)) {
      const n = m[2].replace(/[.,]$/, '');
      if (/^(19|20)\d\d$/.test(n)) continue;
      known.push({ n, before: word(m[1]), after: word(m[3]) });
    }
  }
  const present = new Set((text.match(NUMBER_RE) ?? []).map(normNum));
  return text.replace(PLACEHOLDER_RE, (hole, offset: number, whole: string) => {
    const before = word(whole.slice(0, offset).match(/([A-Za-z’']+)\s*$/)?.[1]);
    const rest = whole.slice(offset + hole.length);
    const pct = rest.startsWith('%');
    const after = word(rest.replace(/^%/, '').match(/^\s*([A-Za-z’']+)/)?.[1]);
    const fits = [...new Set(known.filter((k) => !present.has(normNum(k.n)) && ((before && k.before === before) || (after && k.after === after))).map((k) => k.n))];
    if (fits.length !== 1) return hole;
    present.add(normNum(fits[0]));
    return pct ? fits[0].replace(/%$/, '') : fits[0];
  });
}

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
 * - swap and entry need fromBank (the UI no longer asks a yes/no question, so claimCheck is optional)
 * - a flag is added whenever the deterministic check finds something, whatever the model said (rule 4)
 */
export function sanitizeSuggestion(
  s: Suggestion,
  ctx: { facts: Fact[]; doc: ResumeDoc; reqIds: Set<string>; noFlags?: boolean },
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
  } else if (s.op.kind === 'entry') {
    const { sectionId } = s.op;
    if (!ctx.doc.sections.some((sec) => sec.id === sectionId)) return { ok: false, reason: `${s.id}: section ${sectionId} not in doc` };
    if (!s.op.entryTitle.trim()) return { ok: false, reason: `${s.id}: new entry has no title` };
    out.current = `(new entry: ${s.op.entryTitle.trim()})`;
    out.fromBank = true;
  } else {
    if (!idx.entries.has(s.op.removeEntryId)) return { ok: false, reason: `${s.id}: entry ${s.op.removeEntryId} not in doc` };
    if (!factById.has(s.op.factId)) return { ok: false, reason: `${s.id}: swap fact ${s.op.factId} unknown` };
    out.fromBank = true;
  }
  if (out.kind === 'wording') delete out.claimCheck;

  const sources = s.sources.map((id) => factById.get(id)!);
  const restored = restoreKnownNumbers(out.suggested, out.current, sources);
  if (restored !== out.suggested) {
    notes.push(`${s.id}: placeholder replaced with the number already in the bullet or facts`);
    out.suggested = restored;
  }
  if (out.flag) out.flag = { ...out.flag, saferText: restoreKnownNumbers(out.flag.saferText, out.current, sources) };
  const warnings = checkClaims(stripPlaceholders(out.suggested), sources);
  if (ctx.noFlags) delete out.flag;
  else if (warnings.length && !out.flag) {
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
  return { ok: true, suggestion: out, notes };
}

/** Requirements the server computes `resolvedBy` for: suggestions that target a requirement and are not flagged away. */
export function toRequirements(
  model: Omit<Requirement, 'resolvedBy' | 'needs' | 'fallback' | 'unlockedBy'>[],
  suggestions: Suggestion[],
  facts: Fact[],
  doc?: ResumeDoc,
): { reqs: Requirement[]; notes: string[] } {
  const factIds = new Set(facts.map((f) => f.id));
  // The model sometimes cites a resume line or entry id (p1b4, p1) instead of a fact id: use the fact that line came from.
  const lineFact = new Map<string, string>();
  for (const s of doc?.sections ?? [])
    for (const e of s.entries) {
      if (e.factId) lineFact.set(e.id, e.factId);
      for (const b of e.bullets) if (b.factId) lineFact.set(b.id, b.factId);
    }
  const notes: string[] = [];
  const reqs = model.map((r) => {
    const mapped = r.evidence.map((id) => (factIds.has(id) ? id : (lineFact.get(id) ?? id)));
    if (mapped.some((id, i) => id !== r.evidence[i])) notes.push(`${r.id}: resume line ids mapped to their facts`);
    const evidence = [...new Set(mapped.filter((id) => factIds.has(id)))];
    if (evidence.length !== new Set(mapped).size) notes.push(`${r.id}: dropped unknown evidence ids (${mapped.filter((id) => !factIds.has(id)).join(', ')})`);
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

const SECTION_FOR: Partial<Record<Fact['category'], RegExp>> = {
  project: /project/i,
  experience: /experience|employment|work/i,
  activity: /activit|leadership|involvement|volunteer/i,
  education: /education/i,
};

const SMALL_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'for', 'to', 'in', 'on', 'with', 'by', 'at']);
/** "warehouse management project (Java, Spring)" -> "Warehouse Management Project (Java, Spring)". Words with capitals are left alone. */
export function titleCase(t: string): string {
  return t.trim().replace(/[A-Za-z][\w'’.+#-]*/g, (w, i: number) => (w !== w.toLowerCase() || (i > 0 && SMALL_WORDS.has(w)) ? w : w[0].toUpperCase() + w.slice(1)));
}

type TitleStyle = 'paren' | 'colon' | 'pipe' | 'dash' | 'plain';
const TITLE_STYLES: [Exclude<TitleStyle, 'plain'>, RegExp][] = [
  ['paren', /^(.+?)\s*\(([^)]+)\)\s*$/],
  ['pipe', /^(.+?)\s+\|\s+(.+)$/],
  ['dash', /^(.+?)\s+[–—-]\s+(.+)$/],
  ['colon', /^(.+?):\s+(.+)$/],
];
function splitTitle(t: string): { style: TitleStyle; name: string; tech: string } {
  for (const [style, re] of TITLE_STYLES) {
    const m = t.trim().match(re);
    if (m) return { style, name: m[1].trim(), tech: m[2].trim() };
  }
  return { style: 'plain', name: t.trim(), tech: '' };
}
const JOIN: Record<TitleStyle, (name: string, tech: string) => string> = {
  paren: (n, t) => `${n} (${t})`,
  colon: (n, t) => `${n}: ${t}`,
  pipe: (n, t) => `${n} | ${t}`,
  dash: (n, t) => `${n} – ${t}`,
  plain: (n) => n,
};

/** Add the tools to a title that lists none: "Warehouse Management Project" + [Java, Spring] -> "Warehouse Management Project (Java, Spring)". */
export function withTools(title: string, tools: string[]): string {
  const { name, tech } = splitTitle(title);
  if (tech || !tools.length) return title.trim();
  return JOIN.paren(name, tools.join(', '));
}

/** Buzzwords the bullet prompt bans, removed or swapped for plain words when the model uses them anyway. */
const BUZZ: [RegExp, string][] = [
  [/\bleveraged\b/gi, 'used'], [/\bleveraging\b/gi, 'using'], [/\bleverage\b/gi, 'use'],
  [/\butilized\b/gi, 'used'], [/\butilizing\b/gi, 'using'], [/\butilize\b/gi, 'use'],
  [/\s*\b(seamlessly|seamless|robust|cutting-edge|state-of-the-art|synergistic)\b,?/gi, ''],
];
export function plainWords(text: string): string {
  let t = text;
  for (const [re, to] of BUZZ) t = t.replace(re, (m) => (to && m[0] === m[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to));
  return t.replace(/\s{2,}/g, ' ').replace(/\s+([,.;])/g, '$1').trim();
}

const IRREGULAR: Record<string, string> = {
  build: 'built', write: 'wrote', lead: 'led', make: 'made', run: 'ran', teach: 'taught', set: 'set', put: 'put', get: 'got',
  find: 'found', give: 'gave', take: 'took', begin: 'began', drive: 'drove', grow: 'grew', hold: 'held', keep: 'kept', send: 'sent', spend: 'spent',
};
const BASE_VERBS = new Set([
  ...Object.keys(IRREGULAR),
  'develop', 'design', 'implement', 'create', 'use', 'deploy', 'test', 'integrate', 'automate', 'improve', 'optimize', 'analyze', 'manage', 'maintain',
  'collaborate', 'contribute', 'configure', 'containerize', 'document', 'engineer', 'establish', 'launch', 'migrate', 'model', 'prototype', 'refactor',
  'research', 'support', 'train', 'add', 'apply', 'architect', 'code', 'construct', 'coordinate', 'debug', 'deliver', 'enhance', 'evaluate', 'expose',
  'handle', 'host', 'mentor', 'monitor', 'organize', 'package', 'plan', 'present', 'program', 'publish', 'reduce', 'review', 'script', 'ship', 'store',
  'track', 'utilize', 'visualize', 'connect', 'leverage', 'produce', 'process', 'query', 'scale', 'secure', 'serve', 'simplify', 'streamline', 'tune',
]);
/** A bullet should open with a past-tense verb: "Build a warehouse app" -> "Built a warehouse app". Other openings are left alone. */
export function pastTenseLead(text: string): string {
  const m = text.match(/^([A-Za-z]+)(.*)$/s);
  if (!m) return text;
  const w = m[1].toLowerCase();
  if (!BASE_VERBS.has(w)) return text;
  let past = IRREGULAR[w];
  if (!past) {
    if (w.endsWith('e')) past = w + 'd';
    else if (/[^aeiou]y$/.test(w)) past = w.slice(0, -1) + 'ied';
    else if (w === 'plan' || w === 'ship') past = w + w.slice(-1) + 'ed';
    else past = w + 'ed';
  }
  return past[0].toUpperCase() + past.slice(1) + m[2];
}

/**
 * Write a new entry's title the way the other entries in its section are written, e.g. "ClubHub: Flask, Docker"
 * versus "ClubHub (Flask, Docker)". When none of them list tools, the new title doesn't either.
 */
export function matchTitleStyle(title: string, siblings: string[]): string {
  const own = splitTitle(title);
  const styles = siblings.filter(Boolean).map((t) => splitTitle(t).style);
  if (!styles.length) return title.trim();
  const count = new Map<TitleStyle, number>();
  for (const st of styles) count.set(st, (count.get(st) ?? 0) + 1);
  const withTech = [...count].filter(([st]) => st !== 'plain').sort((a, b) => b[1] - a[1]);
  // Mostly plain titles: keep it plain. Otherwise use the most common way of listing tools.
  const target: TitleStyle = (count.get('plain') ?? 0) > styles.length / 2 || !withTech.length ? 'plain' : withTech[0][0];
  if (!own.tech) return own.name;
  return JOIN[target](own.name, own.tech);
}

/**
 * Where a chat suggestion for a newly saved fact goes. The model sometimes attaches new work to the "closest" existing
 * project, which puts it under the wrong title. A fact with a parent goes under the entry for that parent; a fact without
 * one is new work, so it gets a new entry in the section that matches its category.
 */
export function placeNewWork(op: SuggestionOp, fact: Fact, doc: ResumeDoc): SuggestionOp {
  const placed = placeOp(op, fact, doc);
  if (placed.kind !== 'entry') return placed;
  const siblings = doc.sections.find((s) => s.id === placed.sectionId)?.entries.map((e) => e.title) ?? [];
  const { name, tech } = splitTitle(placed.entryTitle);
  return { ...placed, entryTitle: matchTitleStyle(tech ? JOIN.paren(titleCase(name), tech) : titleCase(name), siblings) };
}

function placeOp(op: SuggestionOp, fact: Fact, doc: ResumeDoc): SuggestionOp {
  const entries = doc.sections.flatMap((sec) => sec.entries.map((e) => ({ sec, e })));
  if (fact.parentId) {
    const own = entries.find(({ e }) => e.factId === fact.parentId) ?? entries.find(({ e }) => e.bullets.some((b) => b.factId === fact.parentId));
    if (own) return { kind: 'add', entryId: own.e.id };
    return op;
  }
  if (op.kind === 'swap') return op;
  if (op.kind === 'entry') {
    if (doc.sections.some((s) => s.id === op.sectionId)) return op;
    // The model sometimes names the section ("Projects") instead of giving its id.
    const byTitle = doc.sections.find((s) => s.title.trim().toLowerCase() === op.sectionId.trim().toLowerCase());
    if (byTitle) return { ...op, sectionId: byTitle.id };
  }
  const re = SECTION_FOR[fact.category];
  const near = op.kind === 'add' ? entries.find(({ e }) => e.id === op.entryId)?.sec : undefined;
  const sec = (re && doc.sections.find((s) => re.test(s.title))) ?? near ?? doc.sections.find((s) => s.entries.some((e) => e.title));
  if (!sec) return op;
  if (op.kind === 'entry') return { ...op, sectionId: sec.id };
  return { kind: 'entry', sectionId: sec.id, entryTitle: fact.title, entryMeta: fact.meta ?? '' };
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
