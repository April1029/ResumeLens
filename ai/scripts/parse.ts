// Live check for parseResume: Jordan's resume text vs the scripted PARSED_FACTS / MASTER_DOC.
import { MASTER_DOC, PARSED_FACTS, RESUME_TEXT } from '../../client/src/data/demo';
import { parseResume } from '../src/tasks';

let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
};
const t0 = Date.now();
const out = await parseResume({ resumeText: RESUME_TEXT }).catch((e) => {
  console.error('Provider error:', (e as Error).cause ?? e);
  process.exit(1);
});
console.log(`parse took ${((Date.now() - t0) / 1000).toFixed(1)}s; ${out.facts.length} facts (expected ${PARSED_FACTS.length})`);
console.log('warnings:', out.warnings);
console.log('fact ids:', out.facts.map((f) => f.id).join(' '));

const ids = new Set(out.facts.map((f) => f.id));
const cat = (c: string) => out.facts.filter((f) => f.category === c).length;
const want = (c: string) => PARSED_FACTS.filter((f) => f.category === c).length;
for (const c of ['education', 'experience', 'project', 'activity', 'skill']) check(`${c} facts: ${cat(c)} (expected ${want(c)})`, cat(c) === want(c));
check('all facts origin = resume', out.facts.every((f) => f.origin === 'resume'));
check('fact ids unique', ids.size === out.facts.length);
check('parentId points to an existing fact', out.facts.every((f) => !f.parentId || ids.has(f.parentId)));

const bullets = out.doc.sections.flatMap((s) => s.entries.flatMap((e) => e.bullets));
const wantBullets = MASTER_DOC.sections.flatMap((s) => s.entries.flatMap((e) => e.bullets));
check(`bullets: ${bullets.length} (expected ${wantBullets.length})`, bullets.length === wantBullets.length);
check('every bullet is verbatim from the resume (no warnings)', out.warnings.every((w) => !/not copied exactly/.test(w)));
check('every entry/bullet factId exists', out.doc.sections.every((s) => s.entries.every((e) => (!e.factId || ids.has(e.factId)) && e.bullets.every((b) => !b.factId || ids.has(b.factId)))));
const norm = (t: string) => t.replace(/[’']/g, "'");
const missing = wantBullets.filter((b) => !bullets.some((x) => norm(x.text) === norm(b.text)));
check('all master bullets present', missing.length === 0, missing.map((b) => b.id).join(','));
check('name and section titles', out.doc.name === MASTER_DOC.name && out.doc.sections.map((s) => s.title.toLowerCase()).join() === MASTER_DOC.sections.map((s) => s.title.toLowerCase()).join(), out.doc.sections.map((s) => s.title).join('|'));
const bad = out.facts.flatMap((f) => f.details.filter((d) => !norm(RESUME_TEXT).toLowerCase().includes(norm(d).toLowerCase().replace(/[.]$/, ''))).map((d) => `${f.id}: ${d}`));
check('fact details are copied from the resume', bad.length === 0, bad.join(' | '));
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
