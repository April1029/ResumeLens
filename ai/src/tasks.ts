// The five endpoints from docs/api-contract.md as plain async functions. The backend only calls these.
import type { z } from 'zod';
import type { Fact, PostingRequirement, Requirement, ResumeDoc, Suggestion, SuggestionOp } from '../../shared/types';
import { generateJson } from './llm';
import * as P from './prompts';
import * as S from './schemas';
import type { AnalyzeResult, ClaimWarning } from './schemas';
import { LIMITS, mergeConfirmed, tidyExtractedRequirements, checkClaims, cleanBullets, factRestatesUser, foldBulletlessEntries, resumeLines, stripMarker, nextChildId, nextId, norm, pastTenseLead, placeNewWork, plainWords, withTools, sanitizeGapsAndTrims, sanitizeSuggestion, stripPlaceholders, toRequirements } from './validate';

export class InputError extends Error {
  readonly code = 'invalid_input';
  readonly retryable = false;
}
const MAX_TEXT = 30_000;
const needText = (t: string | undefined, what: string) => {
  if (!t?.trim()) throw new InputError(`${what} is empty.`);
  if (t.length > MAX_TEXT) throw new InputError(`${what} is over ${MAX_TEXT} characters.`);
};

/** Compact doc view for prompts: ids and text only (rule 6: minimal data to the provider). */
const docForPrompt = (doc: ResumeDoc) =>
  doc.sections.map((s) => ({ sectionId: s.id, section: s.title, entries: s.entries.map((e) => ({ id: e.id, title: e.title, meta: e.meta, bullets: e.bullets.map((b) => ({ id: b.id, text: b.text })) })) }));
const factsForPrompt = (facts: Fact[]) => facts.map(({ id, title, details, parentId, origin }) => ({ id, title, details, parentId, origin }));

// ---------- 1. parse-resume ----------
export async function parseResume(input: { resumeText: string }): Promise<{ facts: Fact[]; doc: ResumeDoc; warnings: string[] }> {
  needText(input.resumeText, 'Resume text');
  const out = await generateJson({ name: 'parse_resume', system: P.PARSE_RESUME_SYSTEM, user: `RESUME TEXT:\n${input.resumeText}`, schema: S.ParseResumeOutput, tier: 'fast', maxTokens: 12000 });
  const facts: Fact[] = out.facts.map((f) => ({ ...f, origin: 'resume' }));
  out.doc = foldBulletlessEntries(cleanBullets(out.doc)).doc;
  const ids = new Set(facts.map((f) => f.id));
  const warnings = [...out.warnings];
  const source = norm(input.resumeText);
  const lines = resumeLines(input.resumeText);
  for (const s of out.doc.sections) for (const e of s.entries) {
    if (e.factId && !ids.has(e.factId)) { warnings.push(`Entry "${e.title}" cites an unknown fact; link removed.`); e.factId = undefined; }
    for (const b of e.bullets) {
      if (b.factId && !ids.has(b.factId)) b.factId = undefined;
      if (!lines.has(norm(b.text))) warnings.push(`A line was not copied exactly from your resume: "${b.text.slice(0, 60)}"`);
    }
  }
  for (const f of facts) for (const d of f.details) {
    if (!source.includes(norm(stripMarker(d)).replace(/\.$/, ''))) warnings.push(`Fact ${f.id} has a detail not copied from your resume: "${d.slice(0, 60)}"`);
  }
  return { facts, doc: out.doc, warnings };
}

// ---------- 2a. extract-requirements ----------
/** Posting -> company, role and requirements, for the user to check before analysis. No resume involved. */
export async function extractRequirements(input: { postingText: string; company?: string; role?: string }): Promise<{ company: string; role: string; requirements: PostingRequirement[] }> {
  needText(input.postingText, 'Job posting');
  const out = await generateJson({ name: 'extract_requirements', system: P.EXTRACT_REQUIREMENTS_SYSTEM, user: `JOB POSTING:\n${input.postingText}`, schema: S.ExtractRequirementsOutput, tier: 'fast', maxTokens: 3000 });
  const requirements = tidyExtractedRequirements(out.requirements);
  if (!requirements.length) throw new InputError('We could not find any requirements in this posting. Check that the text is the job posting.');
  return { company: input.company || out.company.trim(), role: input.role || out.role.trim(), requirements };
}

// ---------- 2. analyze-posting ----------
export type AnalyzeStage = 'reading' | 'comparing' | 'checking';
export async function analyzePosting(
  input: { postingText: string; company?: string; role?: string; facts: Fact[]; doc: ResumeDoc; requirements?: PostingRequirement[] },
  opts: { onProgress?: (stage: AnalyzeStage) => void } = {},
): Promise<AnalyzeResult> {
  opts.onProgress?.('reading');
  needText(input.postingText, 'Job posting');
  if (!input.facts.length) throw new InputError('The fact bank is empty.');
  const confirmed = input.requirements;
  if (confirmed) {
    if (!confirmed.length) throw new InputError('Keep at least one requirement to compare.');
    if (confirmed.length > LIMITS.requirements) throw new InputError(`Keep at most ${LIMITS.requirements} requirements.`);
    if (new Set(confirmed.map((r) => r.id)).size !== confirmed.length) throw new InputError('Requirement ids must be unique.');
  }
  const user = [
    `COMPANY: ${input.company ?? '(extract from posting)'}`,
    `ROLE: ${input.role ?? '(extract from posting)'}`,
    `JOB POSTING:\n${input.postingText}`,
    ...(confirmed
      ? [`CONFIRMED REQUIREMENTS (the user checked these). Use exactly these ids, text, short and type in STEP 1: do not add, drop, merge or reword any. Decide base, evidence and note for each:\n${JSON.stringify(confirmed)}`]
      : []),
    `FACT BANK (cite these ids):\n${JSON.stringify(factsForPrompt(input.facts))}`,
    `RESUME (use these ids in op):\n${JSON.stringify(docForPrompt(input.doc))}`,
  ].join('\n\n');
  opts.onProgress?.('comparing');
  const out = await generateJson({ name: 'analyze_posting', system: P.ANALYZE_SYSTEM, user, schema: S.AnalyzeOutput, maxTokens: 16000 });

  opts.onProgress?.('checking');
  const notes: string[] = [];
  let modelReqs = out.requirements.slice(0, LIMITS.requirements);
  if (confirmed) {
    const merged = mergeConfirmed(out.requirements, confirmed);
    modelReqs = merged.reqs;
    notes.push(...merged.notes);
  }
  const reqIds = new Set(modelReqs.map((r) => r.id));
  const suggestions: Suggestion[] = [];
  const takenIds = new Set<string>();
  for (const raw of out.suggestions.slice(0, LIMITS.suggestions)) {
    if (takenIds.has(raw.id)) { notes.push(`${raw.id}: duplicate id, dropped`); continue; }
    const r = sanitizeSuggestion(raw, { facts: input.facts, doc: input.doc, reqIds });
    if (!r.ok) { notes.push(`dropped ${r.reason}`); continue; }
    takenIds.add(raw.id);
    suggestions.push(r.suggestion);
    notes.push(...r.notes);
  }
  const { reqs, notes: reqNotes } = toRequirements(modelReqs, suggestions, input.facts, input.doc);
  notes.push(...reqNotes);
  const { gaps, trims } = sanitizeGapsAndTrims(out.gaps, out.trims, reqs, input.doc);
  for (const r of reqs) if ((r.base === 'bank' || r.base === 'none') && !r.resolvedBy.length && !gaps.some((g) => g.reqId === r.id)) notes.push(`${r.id}: missing gap entry`);
  return { company: input.company || out.company, role: input.role || out.role, requirements: reqs, suggestions, gaps, trims, notes };
}

// ---------- 3. chat ----------
export interface ChatResult { reply: string; newFact: Fact | null; suggestion: Suggestion | null; requirementUpdate: { reqId: string; base: Requirement['base']; evidence: string[] } | null; notes: string[] }
export async function chat(input: { requirement: Requirement; message: string; history: { role: 'assistant' | 'user'; text: string }[]; facts: Fact[]; doc: ResumeDoc; existingSuggestionIds: string[] }): Promise<ChatResult> {
  needText(input.message, 'Message');
  const user = [
    `REQUIREMENT: ${JSON.stringify({ id: input.requirement.id, text: input.requirement.text, base: input.requirement.base })}`,
    `FACT BANK:\n${JSON.stringify(factsForPrompt(input.facts))}`,
    `RESUME:\n${JSON.stringify(docForPrompt(input.doc))}`,
    `CONVERSATION:\n${input.history.map((m) => `${m.role}: ${m.text}`).join('\n')}\nuser: ${input.message}`,
  ].join('\n\n');
  const out = await generateJson({ name: 'chat_turn', system: P.CHAT_SYSTEM, user, schema: S.ChatOutput, maxTokens: 3000 });
  const notes: string[] = [];
  const taken = input.facts.map((f) => f.id);
  let newFact: Fact | null = null;
  const remap = new Map<string, string>();
  if (out.newFact) {
    const parent = out.newFact.parentId && taken.includes(out.newFact.parentId) ? out.newFact.parentId : undefined;
    const id = parent ? nextChildId(parent, taken) : nextId(taken, 'U');
    remap.set(out.newFact.id, id);
    newFact = { ...out.newFact, id, parentId: parent, origin: 'user' };
  }
  const allFacts = newFact ? [...input.facts, newFact] : input.facts;
  let suggestion: Suggestion | null = null;
  if (out.suggestion) {
    const sg = { ...out.suggestion, id: nextId(input.existingSuggestionIds, 'S-'), sources: out.suggestion.sources.map((s) => remap.get(s) ?? s), reqIds: [input.requirement.id], fromBank: true };
    if (newFact) {
      const placed = placeNewWork(sg.op, newFact, input.doc);
      if (JSON.stringify(placed) !== JSON.stringify(sg.op)) notes.push(`suggestion moved: ${JSON.stringify(sg.op)} -> ${JSON.stringify(placed)}`);
      sg.op = placed;
    }
    const r = sanitizeSuggestion(sg, { facts: allFacts, doc: input.doc, reqIds: new Set([input.requirement.id]) });
    if (r.ok) { suggestion = r.suggestion; notes.push(...r.notes); } else notes.push(`dropped ${r.reason}`);
  }
  // Server-computed: a new user fact plus a valid suggestion means this requirement is now supported by the fact bank only.
  const factIds = new Set(allFacts.map((f) => f.id));
  const modelEvidence = (out.requirementUpdate?.evidence ?? []).map((e) => remap.get(e) ?? e).filter((e) => factIds.has(e));
  const ru = newFact && suggestion
    ? { reqId: input.requirement.id, base: 'bank' as const, evidence: [...new Set([...modelEvidence, newFact.id])] }
    : null;
  if (out.newFact && !suggestion) notes.push('fact saved without a valid suggestion');
  return { reply: out.reply, newFact, suggestion, requirementUpdate: ru, notes };
}

// ---------- 3b. gap-bullets: one answer -> a fact + 3 bullet points, reviewed together ----------
export interface GapBulletsResult { needMore: string; fact: Fact | null; suggestions: Suggestion[]; requirementUpdate: { reqId: string; base: Requirement['base']; evidence: string[] } | null; notes: string[] }
export async function gapBullets(input: { requirement: Requirement; answer: string; facts: Fact[]; doc: ResumeDoc; existingSuggestionIds: string[] }): Promise<GapBulletsResult> {
  needText(input.answer, 'Answer');
  const user = [
    `REQUIREMENT: ${JSON.stringify({ id: input.requirement.id, text: input.requirement.text })}`,
    `FACT BANK:\n${JSON.stringify(factsForPrompt(input.facts))}`,
    `RESUME:\n${JSON.stringify(docForPrompt(input.doc))}`,
    `STUDENT ANSWER: ${input.answer}`,
  ].join('\n\n');
  const notes: string[] = [];
  let out: z.infer<typeof S.GapBulletsOutput> = { needMore: '', fact: null, placement: null, tools: [], bullets: [] };
  let problem: string | null = null;
  // Rule 3: only the user's words become facts. One retry with the problem named, then give up rather than save a wrong fact.
  for (let attempt = 0; attempt < 2; attempt++) {
    const prompt = problem ? `${user}\n\nYour previous answer was rejected: ${problem}. Copy numbers and words exactly from the student answer.` : user;
    out = await generateJson({ name: 'gap_bullets', system: P.GAP_BULLETS_SYSTEM, user: prompt, schema: S.GapBulletsOutput, maxTokens: 4000 });
    problem = out.fact ? factRestatesUser(out.fact, input.answer) : null;
    if (!problem) break;
  }
  if (problem && out.fact) {
    // Keep the student's own words as the fact rather than asking them again.
    notes.push(`fact replaced with the answer as written: ${problem}`);
    out.fact = { ...out.fact, details: [input.answer.trim()] };
    if (factRestatesUser(out.fact, input.answer)) out.fact = { ...out.fact, title: input.answer.trim().split(/[.,;\n]/)[0].slice(0, 60) };
  }
  if (!out.fact || !out.bullets.length) {
    return { needMore: out.needMore.trim() || 'Could you say a bit more: what did you build or use, and what was your part?', fact: null, suggestions: [], requirementUpdate: null, notes };
  }
  const taken = input.facts.map((f) => f.id);
  const parent = out.fact.parentId && taken.includes(out.fact.parentId) ? out.fact.parentId : undefined;
  const fact: Fact = { ...out.fact, id: parent ? nextChildId(parent, taken) : nextId(taken, 'U'), parentId: parent, origin: 'user' };
  const allFacts = [...input.facts, fact];
  // Only tools the student actually named go in a new entry's title.
  const said = input.answer.toLowerCase();
  const tools = [...new Set(out.tools.map((t) => t.trim()).filter((t) => t && said.includes(t.toLowerCase())))];
  let placement: SuggestionOp = out.placement ?? { kind: 'entry', sectionId: '', entryTitle: fact.title, entryMeta: fact.meta ?? '' };
  if (placement.kind === 'entry') placement = { ...placement, entryTitle: withTools(placement.entryTitle, tools) };
  const op = placeNewWork(placement, fact, input.doc);
  const ids = [...input.existingSuggestionIds];
  const suggestions: Suggestion[] = [];
  for (const b of out.bullets.slice(0, 3)) {
    const id = nextId(ids, 'S-');
    ids.push(id);
    const sg: Suggestion = { id, reqIds: [input.requirement.id], sources: [fact.id], current: '(no bullet yet)', suggested: pastTenseLead(plainWords(b.suggested).replace(/\.$/, '')), why: b.why, kind: 'detail', fromBank: true, op };
    // Gap bullets may add results the answer didn't state (the card marks those numbers), so no red flag here.
    const r = sanitizeSuggestion(sg, { facts: allFacts, doc: input.doc, reqIds: new Set([input.requirement.id]), noFlags: true });
    if (r.ok) { suggestions.push(r.suggestion); notes.push(...r.notes); } else notes.push(`dropped ${r.reason}`);
  }
  if (!suggestions.length) return { needMore: 'Could you say a bit more: what did you build or use, and what was your part?', fact: null, suggestions: [], requirementUpdate: null, notes };
  return { needMore: '', fact, suggestions, requirementUpdate: { reqId: input.requirement.id, base: 'bank', evidence: [fact.id] }, notes };
}

// ---------- 4. check-claims ----------
/** Deterministic first (instant). The model only adds what rules miss; if it fails we still return the rule results. */
export async function checkClaimsAI(input: { text: string; sources: Fact[]; original?: string }, opts: { useModel?: boolean; timeoutMs?: number } = {}): Promise<{ warnings: ClaimWarning[]; addsNewDetail: boolean; modelChecked: boolean }> {
  const text = stripPlaceholders(input.text);
  let modelChecked = false;
  const warnings = checkClaims(text, input.sources);
  let addsNewDetail = warnings.length > 0;
  if (opts.useModel !== false && text.trim()) {
    try {
      const user = `FACTS:\n${JSON.stringify(factsForPrompt(input.sources))}\n\nORIGINAL LINE: ${input.original ?? '(none)'}\nSTUDENT TEXT: ${text}`;
      const call = generateJson({ name: 'judge_claims', system: P.CLAIM_JUDGE_SYSTEM, user, schema: S.ClaimJudgeOutput, tier: 'fast', maxTokens: 1500 });
      call.catch(() => {}); // a late failure after the timeout must not surface
      // The model step is a bonus: if it is slow or fails, the rule results above are still returned.
      const j = await Promise.race([call, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('judge timeout')), opts.timeoutMs ?? 8000))]);
      for (const w of j.warnings) if (!warnings.some((x) => norm(x.span) === norm(w.span))) warnings.push(w);
      addsNewDetail = addsNewDetail || j.addsNewDetail;
      modelChecked = true;
    } catch { /* keep deterministic result */ }
  }
  return { warnings, addsNewDetail, modelChecked };
}

// ---------- 5. detail-questions / extract-fact ----------
const YES_NO = /^\s*(did|do|does|is|are|was|were|have|has|can|could|would|will)\b/i;
export async function detailQuestions(input: { facts: Fact[]; max?: number }) {
  const max = Math.min(input.max ?? 5, 8);
  const out = await generateJson({ name: 'detail_questions', system: P.DETAIL_QUESTIONS_SYSTEM, user: `FACT BANK:\n${JSON.stringify(factsForPrompt(input.facts))}\nWrite up to ${max} questions.`, schema: S.DetailQuestionsOutput, tier: 'fast', maxTokens: 2000 });
  const ids = new Set(input.facts.map((f) => f.id));
  const used = new Set<string>();
  const questions = out.questions
    .filter((q) => ids.has(q.targetFactId) && !used.has(q.targetFactId) && !YES_NO.test(q.question) && used.add(q.targetFactId))
    .slice(0, max)
    .map((q, i) => ({ ...q, id: `Q${i + 1}` }));
  return { questions };
}

export async function extractFact(input: { question: string; answer: string; targetFactId?: string; facts: Fact[] }): Promise<{ facts: Fact[] }> {
  needText(input.answer, 'Answer');
  const base = `QUESTION: ${input.question}\nTARGET FACT: ${input.targetFactId ?? '(none: new work)'}\nEXISTING FACTS:\n${JSON.stringify(factsForPrompt(input.facts))}\nSTUDENT ANSWER: ${input.answer}`;
  let out: z.infer<typeof S.ExtractFactOutput> = { facts: [] };
  let problem: string | null = null;
  // Rule 3: only the user's words become facts. One retry with the problem named, then drop what still fails.
  for (let attempt = 0; attempt < 2; attempt++) {
    const user = problem ? `${base}\n\nYour previous answer was rejected: ${problem}. Copy numbers and words exactly from the student answer.` : base;
    out = await generateJson({ name: 'extract_fact', system: P.EXTRACT_FACT_SYSTEM, user, schema: S.ExtractFactOutput, tier: 'fast', maxTokens: 2000 });
    problem = out.facts.map((f) => factRestatesUser(f, input.answer)).find(Boolean) ?? null;
    if (!problem) break;
  }
  const taken = new Set(input.facts.map((f) => f.id));
  const parentOk = !!input.targetFactId && taken.has(input.targetFactId);
  const facts = out.facts
    .filter((f) => !factRestatesUser(f, input.answer))
    .map((f) => {
      const id = parentOk ? nextChildId(input.targetFactId!, taken) : nextId(taken, 'U');
      taken.add(id);
      return { ...f, id, origin: 'user' as const, parentId: parentOk ? input.targetFactId : undefined };
    });
  return { facts };
}
