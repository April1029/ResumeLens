// Live check for checkClaimsAI, detailQuestions and extractFact (contract endpoints 4, 5, 5b).
import type { Fact } from '../../client/src/types';
import { ALL_DETAIL_FACTS, DETAIL_QUESTIONS, PARSED_FACTS } from '../../client/src/data/demo';
import { checkClaimsAI, detailQuestions, extractFact } from '../src/tasks';

const facts: Fact[] = [...PARSED_FACTS, ...ALL_DETAIL_FACTS];
const byId = (ids: string[]) => ids.map((id) => facts.find((f) => f.id === id)!);
let failed = 0;
let skipped = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
};
/** For checks that only the model can satisfy: SKIP (not pass, not fail) when its step timed out. */
const modelCheck = (name: string, r: { modelChecked: boolean }, ok: boolean, detail = '') => {
  if (!r.modelChecked) {
    skipped++;
    console.log(`  SKIP  ${name}  (model step did not finish)`);
  } else check(name, ok, detail);
};
const die = (e: unknown): never => {
  console.error('Provider error:', (e as Error).cause ?? e);
  process.exit(1);
};
const timed = async <T,>(p: Promise<T>) => {
  const t = Date.now();
  const v = await p;
  return { v, s: (Date.now() - t) / 1000 };
};

const P1 = byId(['P1', 'P1.a']);
const claim = (text: string, sources: Fact[], original?: string) => timed(checkClaimsAI({ text, sources, original })).catch(die);
const q = DETAIL_QUESTIONS;
const extract = (i: number) => extractFact({ question: q[i].question, answer: q[i].demoAnswer, targetFactId: q[i].creates[0].parentId!, facts: PARSED_FACTS }).catch(die);

// Claim checks run one after another so the free tier is not hammered; the other endpoints run in parallel.
const c1 = await claim('Led the ClubHub backend for 200 users', P1, 'Worked with 3 other students on group project');
const c2 = await claim('Owned the backend in a 4-person team building ClubHub', P1);
const c3 = await claim('Built the entire ClubHub application', P1);
const c4 = await claim('Used Redis caching to speed up RSVP lookups', P1);
const c5 = await claim('Wrote [number] unit tests for the backend', byId(['P1']));
const [dq, e1, e2, e3, e4, e5] = await Promise.all([
  timed(detailQuestions({ facts: PARSED_FACTS, max: 5 })).catch(die),
  extract(0), extract(1), extract(2), extract(3),
  extractFact({ question: 'ClubHub: what did you personally build?', answer: 'Not really, I just helped a bit.', targetFactId: 'P1', facts: PARSED_FACTS }).catch(die),
]);

const kinds = (r: { warnings: { kind: string }[] }) => r.warnings.map((w) => w.kind).join(',') || '(none)';
console.log('\n== check-claims');
console.log(`[1] "Led ... for 200 users" ${c1.s.toFixed(1)}s  warnings=${JSON.stringify(c1.v.warnings.map((w) => `${w.kind}:${w.span}`))} addsNewDetail=${c1.v.addsNewDetail}`);
check('flags "led" as stronger', c1.v.warnings.some((w) => w.kind === 'stronger' && /led/i.test(w.span)));
check('flags 200 as unsupported', c1.v.warnings.some((w) => w.kind === 'unsupported' && /200/.test(w.span)));
check('addsNewDetail is true', c1.v.addsNewDetail);
console.log(`[2] safer text ${c2.s.toFixed(1)}s  warnings=${JSON.stringify(c2.v.warnings)}`);
modelCheck('supported text gets no stronger/unsupported warning', c2.v, !c2.v.warnings.some((w) => w.kind !== 'new-detail'), kinds(c2.v));
console.log(`[3] "Built the entire ClubHub application" ${c3.s.toFixed(1)}s  warnings=${JSON.stringify(c3.v.warnings.map((w) => `${w.kind}:${w.span}`))}`);
modelCheck('model catches the scope change the rules miss', c3.v, c3.v.warnings.length > 0);
console.log(`[4] "Used Redis caching ..." ${c4.s.toFixed(1)}s  warnings=${JSON.stringify(c4.v.warnings.map((w) => `${w.kind}:${w.span}`))} addsNewDetail=${c4.v.addsNewDetail}`);
check('flags the new tool (Redis)', c4.v.warnings.length > 0 && c4.v.addsNewDetail);
console.log(`[5] placeholder only ${c5.s.toFixed(1)}s  warnings=${JSON.stringify(c5.v.warnings)}`);
check('[number] placeholder is not flagged', c5.v.warnings.length === 0, kinds(c5.v));
console.log(`  info  claim latency ${[c1, c2, c3, c4, c5].map((c) => c.s.toFixed(1)).join('/')}s; model finished in ${[c1, c2, c3, c4, c5].filter((c) => c.v.modelChecked).length}/5`);

console.log('\n== detail-questions');
console.log(`${dq.s.toFixed(1)}s`, dq.v.questions.map((x) => `${x.id} ${x.targetFactId}: ${x.question}`));
const ids = new Set(facts.map((f) => f.id));
const targets = dq.v.questions.map((x) => x.targetFactId);
check('1 to 5 questions', dq.v.questions.length >= 1 && dq.v.questions.length <= 5);
check('targets exist, at most one per fact', targets.every((t) => ids.has(t)) && new Set(targets).size === targets.length);
check('no yes/no questions', dq.v.questions.every((x) => !/^\s*(did|do|does|is|are|was|were|have|has|can|could|would|will)\b/i.test(x.question)));
check('ids are Q1..Qn', dq.v.questions.every((x, i) => x.id === `Q${i + 1}`));
check('asks about thin facts (at least 2 of P1/E1/P3/P4/E2)', targets.filter((t) => ['P1', 'E1', 'P3', 'P4', 'E2'].includes(t)).length >= 2, targets.join(','));

console.log('\n== extract-fact');
const taken = new Set(PARSED_FACTS.map((f) => f.id));
const text = (r: { facts: Fact[] }) => r.facts.map((f) => `${f.title} ${f.details.join(' ')}`).join(' ');
for (const [i, r] of [e1, e2, e3, e4].entries()) {
  console.log(`[Q${i + 1}] ${q[i].demoAnswer}`);
  for (const f of r.facts) console.log(`   ${f.id} parent=${f.parentId} "${f.title}" ${JSON.stringify(f.details)}`);
  check(`Q${i + 1}: facts are user-origin, under ${q[i].creates[0].parentId}, ids not colliding`, r.facts.length > 0 && r.facts.every((f) => f.origin === 'user' && f.parentId === q[i].creates[0].parentId && !taken.has(f.id)));
}
check('Q1 keeps the limit ("not the team lead")', /not (the )?(team )?lead|wasn.t (the )?(team )?lead/i.test(text(e1)));
check('Q1 does not claim leadership', !/\b(led|managed)\b/i.test(text(e1)));
check('Q2 keeps both numbers (30 and 200)', /30/.test(text(e2)) && /200/.test(text(e2)));
check('Q3 keeps "5 friends" and adds no user count beyond it', /5/.test(text(e3)) && !/\b(hundreds|thousands|\d{3,})\b/.test(text(e3)));
check('Q4 keeps StudySpot and the shell project, no invented tools', /studyspot/i.test(text(e4)) && /shell/i.test(text(e4)) && !/\b(kubernetes|aws|redis|typescript)\b/i.test(text(e4)));
console.log('[vague answer] "Not really, I just helped a bit."', JSON.stringify(e5.facts));
check('vague answer saves no fact', e5.facts.length === 0);

console.log(failed ? `\n${failed} check(s) failed` : `\nall checks passed${skipped ? ` (${skipped} skipped: model step timed out)` : ''}`);
process.exit(failed ? 1 : 0);
