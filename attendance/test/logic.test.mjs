import test from 'node:test';
import assert from 'node:assert/strict';
import { classTime, coverage, describeChange, hoursSummary, isLow, markOf, parseStudents, parseTopics, postedOn, renumber, rosterFor, rosterFromSheets, rosterInstructions, rosterOn, rotateFromMonday, sessionProgress, shareText, sortSyllabus, summarise, syllabusFromSheets, weekday } from '../public/logic.js';

const S = (id, roll, odd = 0, extra = {}) => ({ id, roll, odd, name: '', active: 1, batch_id: 'b', ...extra });
const R = (kind, roster, absent, extra = {}) => ({ kind, roster, absent, remarks: {}, date: '2026-01-05', time: '10:00', topic: '', group_name: '', ...extra });

test('ranges, pasted names and mistakes in a student list', () => {
  assert.equal(parseStudents('1-77', 0).students.length, 77);
  assert.deepEqual(parseStudents('o1–O3', 1).students.map(s => s.roll), ['O1', 'O2', 'O3']);
  assert.deepEqual(parseStudents('1\tAsha Rao\n2, Ravi  K\n3', 0).students, [{ roll: '1', odd: 0, name: 'Asha Rao' }, { roll: '2', odd: 0, name: 'Ravi K' }, { roll: '3', odd: 0 }]);
  assert.deepEqual(parseStudents('08-10', 1).students.map(s => s.roll), ['08', '09', '10']);
  const list = ['1', '2', '01', '02'].map((roll, id) => ({ id, roll }));
  assert.deepEqual(renumber('01-02', 'o1, O2', list), [{ id: 2, roll: 'O1' }, { id: 3, roll: 'O2' }]);
  for (const [a, b, message] of [['01-02', 'O1-O3', /has 2 and the second has 3/], ['01-03', 'O1-O3', /03 is not/], ['01', 'O1 Asha', /only numbers/]]) assert.throws(() => renumber(a, b, list), message);
  assert.equal(parseStudents('1-3\n2', 0).errors.length, 1);
  assert.equal(parseStudents('9-3', 0).errors.length, 1);
  assert.equal(parseStudents('Asha', 0).errors.length, 1);
});

test('a student is only counted for classes they were listed for', () => {
  const students = [S(1, '1'), S(2, '2'), S(3, 'O1', 1), S(4, '4', 0, { active: 0 })];
  const rows = summarise(students, [R('theory', [1, 2, 3], [2]), R('theory', [1, 2, 3], []), R('clinical', [1], [1])]);
  assert.deepEqual(rows.map(r => r.student.roll), ['1', '2', 'O1']);
  assert.deepEqual(rows[1].theory, { held: 2, present: 1, percent: 50 });
  assert.deepEqual(rows[0].clinical, { held: 1, present: 0, percent: 0 });
  assert.equal(rows[1].clinical.percent, null);
  assert.equal(markOf(R('clinical', [1], [1]), 2), '');
});

test('numbers sort as numbers and removed students leave new registers', () => {
  const data = { students: [S(1, '10'), S(2, '9'), S(3, 'O1', 1), S(4, '1', 0, { active: 0 })] };
  assert.deepEqual(rosterFor(data, 'b').map(s => s.roll), ['9', '10', 'O1']);
  assert.deepEqual(rosterFor(data, 'b', { members: [1, 4] }).map(s => s.roll), ['10']);
});

test('the weekday decides who is posted, and a new roster takes over on its first day', () => {
  const data = {
    batches: [{ id: 'jr', name: 'Junior', active: 1 }, { id: 'sr', name: 'Senior', active: 1 }, { id: 'old', name: 'Old', active: 0 }],
    rosters: [
      { batch_id: 'sr', from_date: '2026-12-28', time: '11:00', groups: [{ id: 'A', days: { 1: 'x', 2: 'y' } }, { id: 'B', days: { 1: 'y', 2: 'x' } }] },
      { batch_id: 'jr', from_date: '2026-12-28', time: '09:00', groups: [{ id: 'J', days: { 1: 'x' } }] },
      { batch_id: 'sr', from_date: '2027-01-11', time: '10:00', groups: [{ id: 'B', days: { 1: 'x' } }] },
      { batch_id: 'old', from_date: '2026-12-28', time: '09:00', groups: [{ id: 'O', days: { 1: 'x' } }] },
    ],
  };
  const on = date => postedOn(data, 'x', date).map(p => p.group.id).join();
  assert.equal(weekday('2026-12-28'), 1);
  assert.equal(on('2026-12-28'), 'J,A'); // Monday, earlier class first
  assert.equal(on('2026-12-29'), 'B');
  assert.equal(on('2027-01-03'), ''); // Sunday
  assert.equal(on('2027-01-11'), 'J,B');
  assert.equal(on('2026-12-21'), '');
  assert.equal(rosterOn(data, 'sr', '2027-01-10').time, '11:00');
});

test('rotation from Monday: each batch takes the next one\'s department on the next day', () => {
  const g = rotateFromMonday(['p', 'q', 'r'].map(d => ({ days: { 1: d } })));
  assert.deepEqual(Object.values(g[0].days), ['p', 'q', 'r', 'p', 'q', 'r']);
  assert.deepEqual(Object.values(g[2].days), ['r', 'p', 'q', 'r', 'p', 'q']);
});

test('a roster file: printed spellings are understood, and nothing is returned while something is unclear', () => {
  const names = { s: 'Shalya Tantra', k: 'Shalakya', p: 'Prasuti Tantra & Stree Roga', c: 'Kayachikitsa' };
  const student = (id, batch_id, roll) => ({ id, batch_id, roll, active: 1, name: 'Hidden' });
  const data = {
    batches: [{ id: 'b', name: '2022-23', active: 1 }], departments: Object.entries(names).map(([id, name]) => ({ id, name, active: 1 })),
    students: [student(1, 'b', '1'), student(2, 'b', '2'), student(3, 'b', '3'), student(4, 'b', 'O1'), student(5, 'b', 'O2')],
    rosters: [{ id: 'old', batch_id: 'b', from_date: '2026-12-01', time: '10:00', groups: [{ id: 'gA', name: 'A', members: [], days: {} }] }],
  };
  const head = ['Batch', 'Starts on', 'Time', 'Clinical batch', 'Roll numbers', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const read = (...rows) => rosterFromSheets([[['Instructions']], [['A title'], head, ...rows]], data);
  const A = ['2022-2023', '46384', '0.458333333333333', 'Batch A', '1 – 2', 'Shalya', 'Shalakya Tantra', 'Streerog-Prasuti', 'Kaya Chikitsa', 'SHALYA', '-'];
  const { rosters: [r], errors, unknown } = read(A, ['', '', '', 'B', '3, OB 1–2', 'Shalakya', 'Shalya', 'Kayachikitsa', 'Prasuti', 'Shalya', 'Shalakya']);
  assert.deepEqual([errors, unknown], [[], []]);
  assert.deepEqual([r.from_date, r.time, r.replaces, r.groups.map(g => g.members)], ['2026-12-28', '11:00', null, [[1, 2], [3, 4, 5]]]);
  assert.deepEqual(r.groups[0].days, { 1: 's', 2: 'k', 3: 'p', 4: 'c', 5: 's' });
  assert.equal(r.groups[0].id, 'gA'); // the same clinical batch as in the roster before
  assert.deepEqual(r.doubts, ['1 box is blank.', 'Friday: two batches in Shalya Tantra.']);
  const row = (i, v) => A.map((x, n) => (n === i ? v : x));
  for (const [i, v, message] of [[1, '28/13/2026', /start date/], [2, 'morning', /time/], [4, '46036', /into a date/], [4, '1-9', /4, 5, 6, 7, 8 and 1 more are not in/]]) {
    const bad = read(row(i, v));
    assert.match(bad.errors.join(), message);
    assert.equal(bad.rosters.length, 0);
  }
  assert.match(read(A, row(3, 'B')).errors.join(), /1 is also in A/);
  assert.deepEqual(read(row(5, 'Dravyaguna')), { rosters: [], errors: [], unknown: ['Dravyaguna'], unmatched: [] });
  // a batch under another name: by its year, else asked for, never guessed between two
  const named = (names, chosen) => rosterFromSheets([[head, A]], { ...data, batches: names.map((name, i) => ({ id: i ? `b${i}` : 'b', name, active: 1 })) }, chosen);
  assert.equal(named(['BAMS 2022-23', 'BAMS 2023-24']).rosters[0].batch.id, 'b');
  for (const names of [['Senior', 'Junior'], ['2022 regular', '2022 odd']]) {
    assert.deepEqual([named(names).rosters, named(names).unmatched, named(names).errors], [[], ['2022-2023'], []]);
    assert.equal(named(names, { '2022-2023': 'b' }).rosters[0].batch.id, 'b');
  }
  for (const [v, want] of [['28-12-2026', '2026-12-28'], ['1/2/2027', '2027-02-01'], ['28th December 2026', '2026-12-28'], ['2026-12-28', '2026-12-28']]) assert.equal(read(row(1, v)).rosters[0].from_date, want);
  for (const [v, want] of [['9:00', '09:00'], ['11.00 to 13.00', '11:00'], ['2 pm', '14:00'], ['9', '09:00']]) assert.equal(read(row(2, v)).rosters[0].time, want);
  assert.equal(read(row(1, '01-12-2026')).rosters[0].id, 'old');
  assert.match(rosterFromSheets([[['Batch']]], data).errors[0], /No roster was found/);
  assert.ok(!rosterInstructions(data).join().includes('Hidden'));
});

test('topics pasted from Excel, and which were taught', () => {
  assert.deepEqual(parseTopics('Unit 1\tFever\n\tCough\n\nUnit 2\t"Pain"\nUnit 2\tPain'), [{ section: 'Unit 1', title: 'Fever' }, { section: 'Unit 1', title: 'Cough' }, { section: 'Unit 2', title: 'Pain' }]);
  assert.deepEqual(parseTopics('Fever\nCough'), [{ section: '', title: 'Fever' }, { section: '', title: 'Cough' }]);
  const table = parseTopics('Topic No\tTopic\tPoint No\tPoint\tPaper\tTerm\n1\tEye\t1A\tAnatomy\t1\t2\n\t\t1B\tPhysiology\t1\t2');
  const eye = { section: '1. Eye (Paper 1, Term 2)', paper: '1', term: '2' };
  assert.deepEqual(table, [{ ...eye, title: '1A. Anatomy', code: '1A' }, { ...eye, title: '1B. Physiology', code: '1B' }]);
  const c = coverage([{ id: 1, active: 1 }, { id: 2, active: 1 }, { id: 3, active: 0 }], [{ syllabus: [1], date: '2026-01-02' }, { syllabus: [1], date: '2026-01-01' }, {}]);
  assert.deepEqual(c.map(t => t.dates), [['2026-01-01', '2026-01-02'], []]);
});

test('a syllabus workbook: points and sessions, with mistakes named', () => {
  const points = [['Topic No', 'Topic', 'Point No', 'Point', 'Paper', 'Term'], ['1', 'Eye', '1A', 'Anatomy', '1', '1']];
  const head = ['Topic No', 'Topic', 'Type', 'Session No', 'Session title', 'Points', 'Hours', 'Paper', 'Term', 'Learning objective'];
  const good = syllabusFromSheets([[head, ['1', 'Eye', 'lh', 'LH 1.1', 'Parts', '1a', '2', '1', '1', 'x']], [['Session or point', 'Title']], points]);
  assert.deepEqual(good.errors, []);
  assert.deepEqual(good.topics[1], { section: '1. Eye (Paper 1, Term 1)', title: 'LH 1.1 · Parts', kind: 'LH', code: 'LH 1.1', hours: 2, points: ['1A'], paper: '1', term: '1' });
  assert.equal(good.topics[0].section, good.topics[1].section);
  const bad = syllabusFromSheets([[head, ['1', 'Eye', 'LX', 'LH 1.1', 'Parts', '1Z', '', '1', '1'], ['1', 'Eye', 'LH', 'LH 1.1', 'Again', '', '1', '1', '1']], points]).errors;
  assert.deepEqual(bad, ['Row 2: the type is LH, NLHT or NLHP.', 'Row 2: the hours are missing or not a number.', 'Row 3: LH 1.1 is there twice.', 'LH 1.1: there is no point 1Z.']);
  assert.deepEqual(sortSyllabus([{ id: 1, code: 'LH 10.1', section: '10. B' }, { id: 2, code: 'LH 2.1', section: '2. A' }, { id: 3, code: '', section: '' }]).map(t => t.id), [3, 2, 1]);
});

test('session hours: up to what is allotted, and a practical is done when every clinical batch has had it', () => {
  const s = (id, kind, hours) => ({ id, kind, hours, active: 1, paper: '1', term: '1' });
  const list = [s(1, 'LH', 3), s(2, 'NLHP', 2), s(3, 'NLHP', 4), s(4, 'NLHP', 0), s(5, 'NLHT', 1), { id: 6, kind: '' }];
  const r = (date, syllabus, group_name = '') => ({ date, syllabus, group_name, teacher_name: 'T' });
  const p = sessionProgress(list, [r('2026-01-01', [1, 5]), r('2026-01-02', [1, 5]), r('2026-01-01', [2, 3], 'A'), r('2026-01-02', [2], 'B'), r('2026-01-03', [3, 4])], ['A', 'B']);
  assert.deepEqual(p.map(x => [x.done, x.status]), [[2, 'Partly'], [2, 'Done'], [2, 'Partly'], [0, 'Done'], [1, 'Done']]);
  assert.deepEqual([p[2].groups, p[2].finished], [{ A: 4, B: 2 }, ['A']]);
  const h = hoursSummary(p);
  assert.deepEqual(h.totals.map(x => [x.kind, x.done, x.allotted]), [['LH', 2, 3], ['NLHT', 1, 1], ['NLHP', 4, 6], ['Total', 7, 10]]);
  assert.deepEqual(h.groups.map(x => [x.kind, x.done]), [['NLHP, batch A', 6], ['NLHP, batch B', 4]]);
});

test('low attendance is judged before rounding', () => {
  assert.equal(isLow({ held: 2500, present: 1874 }, 75), true); // 74.96%
  assert.equal(isLow({ held: 4, present: 3 }, 75), false);
  assert.equal(isLow({ held: 0, present: 0 }, 75), false);
});

test('the WhatsApp message', () => {
  const text = shareText(R('theory', [1, 2, 3], [3, 2], { topic: 'Fevers' }), { batch: '2022-23', department: 'Medicine', students: [S(1, '1'), S(2, '2'), S(3, 'O1', 1)] });
  assert.equal(text, '*Attendance: Theory*\n2022-23, Medicine\n5 Jan 2026, 10:00\nTopic: Fevers\nPresent: 1 of 3\n*Absent (2):* 2, O1');
});

test('change history in words; class time rounds to the hour', () => {
  assert.equal(describeChange(R('theory', [1, 2], [1]), R('theory', [1, 2], [2]), id => `#${id}`), 'Absent to present: #1. Present to absent: #2');
  assert.equal(classTime(new Date(2026, 0, 5, 9, 50)), '10:00');
  assert.equal(classTime(new Date(2026, 0, 5, 10, 20)), '10:00');
});
