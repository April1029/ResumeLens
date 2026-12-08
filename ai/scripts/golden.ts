// Golden test (docs/api-contract.md "Test fixtures"): Jordan Lee + Lumen Labs.
//   npm run golden        offline: runs the scripted demo suggestions through the server rules
//   npm run golden:live   calls the real model (needs a key in .env) and checks the contract expectations
import type { Fact } from '../../client/src/types';
import { ALL_DETAIL_FACTS, MASTER_DOC, PARSED_FACTS, POSTING, REQUIREMENTS, SUGGESTIONS } from '../../client/src/data/demo';
import { analyzePosting } from '../src/tasks';
import { sanitizeSuggestion } from '../src/validate';

const facts: Fact[] = [...PARSED_FACTS, ...ALL_DETAIL_FACTS];
let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
};

if (!process.argv.includes('--live')) {
  const reqIds = new Set(REQUIREMENTS.map((r) => r.id));
  for (const s of SUGGESTIONS) {
    const r = sanitizeSuggestion(s, { facts, doc: MASTER_DOC, reqIds });
    check(`demo ${s.id} passes server rules`, r.ok, r.ok ? r.notes.join('; ') : r.reason);
  }
} else {
  const t0 = Date.now();
  const out = await analyzePosting({ postingText: POSTING.text, company: POSTING.company, role: POSTING.role, facts, doc: MASTER_DOC }).catch((e) => {
    console.error('Provider error:', (e as Error).cause ?? e);
    process.exit(1);
  });
  console.log(`analyze took ${((Date.now() - t0) / 1000).toFixed(1)}s; ${out.requirements.length} reqs, ${out.suggestions.length} suggestions`);
  console.log('server notes:', out.notes);
  for (const r of out.requirements) console.log(`  ${r.id} [${r.type}] ${r.base.padEnd(7)} ${r.short} <- ${r.evidence.join(',') || '-'}  | ${r.note}`);
  for (const s of out.suggestions) console.log(`  ${s.id} ${s.kind} ${s.op.kind} reqs=${s.reqIds} src=${s.sources}${s.flag ? ' FLAG' : ''}\n     ${s.current}\n  -> ${s.suggested}`);
  for (const g of out.gaps) console.log(`  gap ${g.reqId} reframe=${g.reframe.possible}: ${g.reframe.text}`);
  const req = (re: RegExp) => out.requirements.find((r) => re.test(r.text));
  const sug = (re: RegExp) => out.suggestions.find((s) => re.test(s.current));
  check('GitHub PRs vs GitLab merge requests not a gap', !out.gaps.some((g) => g.reqId === req(/merge requests/)?.id));
  check('AWS base = none', req(/AWS/)?.base === 'none');
  check('Kubernetes base = none', req(/Kubernetes/)?.base === 'none');
  const aws = out.gaps.find((g) => g.reqId === req(/AWS/)?.id);
  check('AWS gap reframe.possible = false', aws?.reframe.possible === false);
  check('CI/CD requirement is clearer, not none', req(/CI\/CD/)?.base === 'clearer');
  check('no suggestion claims GitLab', !out.suggestions.some((s) => /gitlab/i.test(s.suggested)));
  const tests = sug(/unit tests/i);
  check('unit-tests bullet uses [number], no invented count', !tests || /\[number\]/.test(tests.suggested) || !/\d/.test(tests.suggested));
  check('every suggestion cites existing facts and bullets', out.suggestions.every((s) => s.sources.every((id) => facts.some((f) => f.id === id))));
  check('no suggestion says "led" without a flag', out.suggestions.every((s) => !/\bled\b/i.test(s.suggested) || s.flag));
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
