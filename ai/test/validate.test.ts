import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Fact } from '../../shared/types';
import { ALL_DETAIL_FACTS, MASTER_DOC, PARSED_FACTS, REQUIREMENTS, SUGGESTIONS } from '../../shared/fixtures/demo';
import { mergeConfirmed, tidyExtractedRequirements, checkClaims, cleanBullets, factRestatesUser, foldBulletlessEntries, resumeLines, nextChildId, sanitizeSuggestion, stripPlaceholders, toRequirements, restoreKnownNumbers, placeNewWork, titleCase, matchTitleStyle, pastTenseLead, withTools, plainWords } from '../src/validate';

const facts: Fact[] = [...PARSED_FACTS, ...ALL_DETAIL_FACTS];
const byId = (ids: string[]) => ids.map((id) => facts.find((f) => f.id === id)!);
const ctx = { facts, doc: MASTER_DOC, reqIds: new Set(REQUIREMENTS.map((r) => r.id)) };

test('contract fixtures: "Led" is stronger than "owned the backend, not the lead"', () => {
  const w = checkClaims('Led a team of 4 students to build ClubHub', byId(['P1', 'P1.a']));
  assert.ok(w.some((x) => x.kind === 'stronger' && x.span === 'led'));
});

test('contract fixtures: safer text keeps "owned the backend" and passes', () => {
  assert.deepEqual(checkClaims('Owned the backend in a 4-person team building ClubHub', byId(['P1', 'P1.a'])), []);
});

test('"hundreds" without a number in the facts is unsupported', () => {
  const w = checkClaims('Texted hundreds of riders', byId(['P3']));
  assert.ok(w.some((x) => x.kind === 'unsupported' && x.span === 'hundreds'));
});

test('numbers not in the facts are flagged; numbers in the facts are fine', () => {
  const p1b = byId(['P1']);
  assert.ok(checkClaims('Wrote 120 unit tests', p1b).some((x) => x.span === '120'));
  assert.deepEqual(checkClaims('Wrote unit tests for the backend', p1b), []);
});

test('placeholders do not trigger claim warnings', () => {
  assert.deepEqual(checkClaims(stripPlaceholders('Wrote [number] unit tests'), byId(['P1'])), []);
});

test('"lead" in a fact does not support it when the fact negates it', () => {
  const f: Fact = { id: 'X', category: 'project', title: 'X', details: ['I was not the team lead.'], origin: 'user' };
  assert.ok(checkClaims('Lead the team', [f]).length > 0);
});

const base = SUGGESTIONS[0];

test('rule 1: suggestion citing an unknown fact is dropped', () => {
  const r = sanitizeSuggestion({ ...base, sources: ['P99'] }, ctx);
  assert.equal(r.ok, false);
});
test('rule 1: suggestion with no sources is dropped', () => {
  assert.equal(sanitizeSuggestion({ ...base, sources: [] }, ctx).ok, false);
});
test('rule 5: unknown bullet / entry / requirement are dropped', () => {
  assert.equal(sanitizeSuggestion({ ...base, op: { kind: 'replace', bulletId: 'nope' } }, ctx).ok, false);
  assert.equal(sanitizeSuggestion({ ...base, op: { kind: 'add', entryId: 'nope' } }, ctx).ok, false);
  assert.equal(sanitizeSuggestion({ ...base, reqIds: ['R99'] }, ctx).ok, false);
});
test('derived team size: "3 other students" supports "team of 4"', () => {
  assert.deepEqual(checkClaims('Worked in a team of 4', byId(['P1'])), []);
  assert.ok(checkClaims('Worked in a team of 6', byId(['P1'])).length > 0);
});
test('detail lines no longer need a claimCheck; wording never keeps one', () => {
  assert.ok(sanitizeSuggestion({ ...base, claimCheck: undefined }, ctx).ok);
  assert.ok(sanitizeSuggestion({ ...base, claimCheck: undefined, suggested: 'Wrote [number] REST endpoints in Flask' }, ctx).ok);
  const r = sanitizeSuggestion({ ...base, kind: 'wording' }, ctx);
  assert.ok(r.ok && r.suggestion.claimCheck === undefined);
});
test('rule 4: server adds a flag when the model did not', () => {
  const r = sanitizeSuggestion({ ...base, suggested: 'Led the backend for 500 users' }, ctx);
  assert.ok(r.ok && r.suggestion.flag && r.suggestion.flag.saferText === base.current);
});
test('a saferText that itself fails falls back to the current text', () => {
  const r = sanitizeSuggestion({ ...base, suggested: 'Led it', flag: { kind: 'stronger', message: 'm', saferText: 'Managed 900 people' } }, ctx);
  assert.ok(r.ok && r.suggestion.flag?.saferText === base.current);
});
test('current is replaced by the real bullet text', () => {
  const r = sanitizeSuggestion({ ...base, current: 'something the model invented' }, ctx);
  assert.ok(r.ok && r.suggestion.current === 'Made a web app for campus club events using Flask');
});

test('requirements claiming evidence without any are downgraded to none', () => {
  const { reqs } = toRequirements([{ id: 'R1', text: 't', short: 's', type: 'required', base: 'on', evidence: ['NOPE'], note: '' }], [], facts);
  assert.equal(reqs[0].base, 'none');
});

test('child fact ids do not collide', () => {
  assert.equal(nextChildId('P1', ['P1.a', 'P1.b']), 'P1.c');
});

test('plain-list sections returned as bullet-less entries are folded into bullets', () => {
  const doc = { name: 'N', contact: 'c', sections: [
    { id: 'skills', title: 'Skills', entries: [{ id: 'sk1', factId: 'K-LANG', title: 'Languages: Java', bullets: [] }, { id: 'sk2', factId: 'K-TOOLS', title: 'Tools: Git', bullets: [] }] },
    { id: 'exp', title: 'Experience', entries: [{ id: 'e1', title: 'TA', meta: '2026', bullets: [{ id: 'e1b1', text: 'Graded' }] }] },
  ] };
  const { doc: out, folded } = foldBulletlessEntries(doc);
  assert.deepEqual(folded, ['Skills']);
  assert.equal(out.sections[0].entries.length, 1);
  assert.deepEqual(out.sections[0].entries[0].bullets.map((b) => [b.id, b.text, b.factId]), [['sk1', 'Languages: Java', 'K-LANG'], ['sk2', 'Tools: Git', 'K-TOOLS']]);
  assert.equal(out.sections[1].entries[0].bullets.length, 1);
});

test('cleanBullets strips list markers and drops fragments of a sibling bullet', () => {
  const doc = { name: 'N', contact: 'c', sections: [{ id: 'edu', title: 'Education', entries: [{ id: 'ed1', title: 'B.S.', bullets: [
    { id: 'b1', text: '- GPA 3.7. Coursework: Data Structures, Operating Systems' },
    { id: 'b2', text: 'Data Structures' },
    { id: 'b3', text: "• Dean's List" },
  ] }] }] };
  const texts = cleanBullets(doc).sections[0].entries[0].bullets.map((b) => b.text);
  assert.deepEqual(texts, ['GPA 3.7. Coursework: Data Structures, Operating Systems', "Dean's List"]);
});
test('resumeLines matches whole lines only', () => {
  const lines = resumeLines('EDUCATION\n- GPA 3.7. Coursework: Data Structures, Databases\n');
  assert.ok(lines.has('gpa 3.7. coursework: data structures, databases'));
  assert.ok(!lines.has('data structures'));
});

test('factRestatesUser rejects placeholders and numbers the user never said', () => {
  const say = 'About 30 in office hours. My setup guide is used by ~200 students.';
  assert.equal(factRestatesUser({ title: 'TA', details: ['About 30 students a week', 'about 200 students'] }, say), null);
  assert.match(factRestatesUser({ title: 'TA', details: ['Helped [number] students'] }, say) ?? '', /placeholder/);
  assert.match(factRestatesUser({ title: 'TA', details: ['Helped 50 students'] }, say) ?? '', /50/);
});

// ---------- extract-requirements / confirmed list ----------
const req = (id: string, text: string, type: 'required' | 'nice' = 'required') => ({ id, text, short: text.split(' ')[0], type });

test('tidyExtractedRequirements drops blanks and duplicates, strips markers, renumbers, caps at 12', () => {
  const out = tidyExtractedRequirements([
    req('R1', '- Python'), req('R7', '  '), req('R3', 'python'), req('R9', 'REST APIs', 'nice'),
    ...Array.from({ length: 15 }, (_, i) => req(`X${i}`, `Skill ${i}`)),
  ]);
  assert.equal(out.length, 12);
  assert.deepEqual(out.slice(0, 2), [{ id: 'R1', text: 'Python', short: '-', type: 'required' }, { id: 'R2', text: 'REST APIs', short: 'REST', type: 'nice' }]);
  assert.deepEqual(out.map((r) => r.id), Array.from({ length: 12 }, (_, i) => `R${i + 1}`));
});

test('tidyExtractedRequirements fills an empty short from the text', () => {
  assert.equal(tidyExtractedRequirements([{ id: 'R1', text: 'Experience with cloud platforms', short: ' ', type: 'nice' }])[0].short, 'Experience with cloud');
});

test('mergeConfirmed keeps the user list: their text and type, model judgment, nothing added', () => {
  const model = [
    { id: 'R1', text: 'Python (model reworded)', short: 'Py', type: 'nice' as const, base: 'on' as const, evidence: ['K-LANG'], note: 'On resume.' },
    { id: 'R9', text: 'Invented by the model', short: 'X', type: 'required' as const, base: 'none' as const, evidence: [], note: '' },
  ];
  const confirmed = [req('R1', 'Python', 'required'), req('R4', 'Kubernetes', 'nice')];
  const { reqs, notes } = mergeConfirmed(model, confirmed);
  assert.deepEqual(reqs.map((r) => r.id), ['R1', 'R4']);
  assert.deepEqual([reqs[0].text, reqs[0].type, reqs[0].base, reqs[0].evidence], ['Python', 'required', 'on', ['K-LANG']]);
  assert.deepEqual([reqs[1].base, reqs[1].evidence], ['none', []]);
  assert.match(reqs[1].note, /Not checked/);
  assert.ok(notes.some((n) => n.startsWith('R9')) && notes.some((n) => n.startsWith('R4')));
});

test('confirmed list: a suggestion targeting a dropped requirement is dropped by sanitizeSuggestion', () => {
  const s = SUGGESTIONS[0];
  const r = sanitizeSuggestion({ ...s, reqIds: ['R99'] }, { ...ctx, reqIds: new Set(['R1']) });
  assert.equal(r.ok, false);
});

const userFact = (details: string[], meta?: string): Fact => ({ id: 'U1', category: 'project', title: 'Caching layer', meta, details, origin: 'user' });

test('restoreKnownNumbers: a number the user gave replaces [number]', () => {
  const f = userFact(['Added Redis caching that reduced page load time by 25%']);
  assert.equal(restoreKnownNumbers('Cut page load time by [number] with Redis caching', 'Added caching', [f]), 'Cut page load time by 25% with Redis caching');
  assert.equal(restoreKnownNumbers('Cut page load time by [number]% with Redis caching', 'Added caching', [f]), 'Cut page load time by 25% with Redis caching');
});

test('restoreKnownNumbers: a number already in the bullet comes back', () => {
  assert.equal(restoreKnownNumbers('Collaborated with [number] other students on a group project', 'Worked with 3 other students on group project', []), 'Collaborated with 3 other students on a group project');
});

test('restoreKnownNumbers: an unrelated number is not used', () => {
  const f = userFact(['Worked with 3 other students']);
  assert.equal(restoreKnownNumbers('Wrote unit tests covering [number] API endpoints', 'Wrote unit tests', [f]), 'Wrote unit tests covering [number] API endpoints');
});

test('restoreKnownNumbers: dates and years are never used', () => {
  const f = userFact(['Shipped in 2025'], 'Fall 2025');
  assert.equal(restoreKnownNumbers('Shipped in [number]', 'Shipped it', [f]), 'Shipped in [number]');
});

test('restoreKnownNumbers: two candidates that both fit stay a placeholder', () => {
  const f = userFact(['Served 30 students', 'Later served 200 students']);
  assert.equal(restoreKnownNumbers('Supported [number] students', 'Helped students', [f]), 'Supported [number] students');
});

test('sanitizeSuggestion fills a known number', () => {
  const f = userFact(['Reduced page load time by 25%']);
  const s = { ...SUGGESTIONS[0], kind: 'detail' as const, sources: ['U1'], suggested: 'Reduced page load time by [number]', claimCheck: undefined, flag: undefined };
  const r = sanitizeSuggestion(s, { ...ctx, facts: [...facts, f] });
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.suggestion.suggested, 'Reduced page load time by 25%');
  }
});

test('toRequirements maps a cited resume line id to the fact it came from', () => {
  const line = MASTER_DOC.sections.flatMap((s) => s.entries).flatMap((e) => e.bullets).find((b) => b.factId)!;
  const { reqs } = toRequirements([{ id: 'R1', text: 't', short: 's', type: 'required', base: 'clearer', evidence: [line.id], note: '' }], [], facts, MASTER_DOC);
  assert.deepEqual(reqs[0].evidence, [line.factId]);
  assert.equal(reqs[0].base, 'clearer');
});

// ---------- placeNewWork: new work from the gap chat ----------
const projSec = MASTER_DOC.sections.find((s) => /project/i.test(s.title))!;
const wms: Fact = { id: 'U1', category: 'project', title: 'Warehouse Management System', details: ['Built it with Java and Spring'], origin: 'user' };

test('placeNewWork: a new project the model attached to another project becomes its own entry', () => {
  const op = placeNewWork({ kind: 'add', entryId: 'p1' }, wms, MASTER_DOC);
  assert.deepEqual(op, { kind: 'entry', sectionId: projSec.id, entryTitle: 'Warehouse Management System', entryMeta: '' });
});

test('placeNewWork: a new entry the model already chose is kept', () => {
  const op = { kind: 'entry' as const, sectionId: projSec.id, entryTitle: 'Warehouse Management System (Java, Spring)', entryMeta: '' };
  assert.deepEqual(placeNewWork(op, wms, MASTER_DOC), op);
});

test('placeNewWork: a section title instead of an id is mapped to the id', () => {
  const op = placeNewWork({ kind: 'entry', sectionId: 'Projects', entryTitle: 'WMS (Java)', entryMeta: '' }, wms, MASTER_DOC);
  assert.deepEqual(op, { kind: 'entry', sectionId: projSec.id, entryTitle: 'WMS (Java)', entryMeta: '' });
  const bad = placeNewWork({ kind: 'entry', sectionId: 'Side work', entryTitle: 'WMS (Java)', entryMeta: '' }, wms, MASTER_DOC);
  assert.deepEqual(bad, { kind: 'entry', sectionId: projSec.id, entryTitle: 'WMS (Java)', entryMeta: '' });
});

test('placeNewWork: work that belongs to an existing project goes under that project', () => {
  const child: Fact = { ...wms, id: 'P1.c', title: 'Wrote the CI pipeline', parentId: 'P1' };
  const p1 = projSec.entries.find((e) => e.factId === 'P1')!;
  assert.deepEqual(placeNewWork({ kind: 'add', entryId: 'p2' }, child, MASTER_DOC), { kind: 'add', entryId: p1.id });
  assert.deepEqual(placeNewWork({ kind: 'entry', sectionId: projSec.id, entryTitle: 'x', entryMeta: '' }, child, MASTER_DOC), { kind: 'add', entryId: p1.id });
});

test('sanitizeSuggestion: a new entry needs a real section and a title', () => {
  const base = { id: 'S-9', reqIds: ['R1'], sources: ['P1'], current: '(no bullet yet)', suggested: 'Built a warehouse app with Java', why: 'w', kind: 'detail' as const, claimCheck: 'Did you build it?' };
  const ctx = { facts: PARSED_FACTS, doc: MASTER_DOC, reqIds: new Set(['R1']) };
  const ok = sanitizeSuggestion({ ...base, op: { kind: 'entry', sectionId: projSec.id, entryTitle: 'Warehouse Management System', entryMeta: '' } }, ctx);
  assert.ok(ok.ok);
  if (ok.ok) { assert.equal(ok.suggestion.fromBank, true); assert.equal(ok.suggestion.current, '(new entry: Warehouse Management System)'); }
  assert.equal(sanitizeSuggestion({ ...base, op: { kind: 'entry', sectionId: 'nope', entryTitle: 'W', entryMeta: '' } }, ctx).ok, false);
  assert.equal(sanitizeSuggestion({ ...base, op: { kind: 'entry', sectionId: projSec.id, entryTitle: ' ', entryMeta: '' } }, ctx).ok, false);
});

test('titleCase capitalizes plain words and keeps tool names and small words', () => {
  assert.equal(titleCase('warehouse management project (Java, Spring)'), 'Warehouse Management Project (Java, Spring)');
  assert.equal(titleCase('study helper for the CS 101 course'), 'Study Helper for the CS 101 Course');
  assert.equal(titleCase('iOS app with node.js'), 'iOS App with Node.js');
});

test('matchTitleStyle writes a new entry the way its section already does', () => {
  const t = 'Warehouse Management System (Java, Spring)';
  assert.equal(matchTitleStyle(t, ['ClubHub: Flask, PostgreSQL, Docker', 'Pathfinder: JavaScript']), 'Warehouse Management System: Java, Spring');
  assert.equal(matchTitleStyle(t, ['ClubHub (Flask, PostgreSQL, Docker)']), t);
  assert.equal(matchTitleStyle('Warehouse Management System: Java, Spring', ['ClubHub | Flask, Docker']), 'Warehouse Management System | Java, Spring');
  assert.equal(matchTitleStyle(t, ['ClubHub', 'Pathfinder Visualizer']), 'Warehouse Management System');
  assert.equal(matchTitleStyle(t, []), t);
});

test('placeNewWork matches the section title style and capitalizes the name', () => {
  const doc = { name: 'N', contact: 'c', sections: [{ id: 'proj', title: 'PROJECTS', entries: [{ id: 'p1', title: 'ClubHub: Flask, PostgreSQL, Docker', bullets: [{ id: 'p1b1', text: 'Built it' }] }] }] };
  const op = placeNewWork({ kind: 'entry', sectionId: 'proj', entryTitle: 'warehouse management system (Java, Spring)', entryMeta: '' }, wms, doc);
  assert.deepEqual(op, { kind: 'entry', sectionId: 'proj', entryTitle: 'Warehouse Management System: Java, Spring', entryMeta: '' });
});

test('pastTenseLead turns an opening base verb into past tense and leaves the rest alone', () => {
  assert.equal(pastTenseLead('Build a warehouse app'), 'Built a warehouse app');
  assert.equal(pastTenseLead('Develop the inventory REST API'), 'Developed the inventory REST API');
  assert.equal(pastTenseLead('Implement the order module'), 'Implemented the order module');
  assert.equal(pastTenseLead('Create a dashboard'), 'Created a dashboard');
  assert.equal(pastTenseLead('Plan sprints'), 'Planned sprints');
  assert.equal(pastTenseLead('Built a warehouse app'), 'Built a warehouse app');
  assert.equal(pastTenseLead('Inventory REST API in Java'), 'Inventory REST API in Java');
});

test('withTools adds tools only when the title lists none', () => {
  assert.equal(withTools('Warehouse Management Project', ['Java', 'Spring']), 'Warehouse Management Project (Java, Spring)');
  assert.equal(withTools('Warehouse Management Project: Java', ['Java', 'Spring']), 'Warehouse Management Project: Java');
  assert.equal(withTools('Warehouse Management Project', []), 'Warehouse Management Project');
});

test('plainWords removes banned buzzwords and keeps the sentence readable', () => {
  assert.equal(plainWords('Developed a frontend using React Router for seamless page navigation'), 'Developed a frontend using React Router for page navigation');
  assert.equal(plainWords('Leveraged Spring to build a robust, scalable API'), 'Used Spring to build a scalable API');
  assert.equal(plainWords('Utilized Docker to ship services'), 'Used Docker to ship services');
});
