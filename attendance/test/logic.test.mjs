import test from 'node:test';
import assert from 'node:assert/strict';
import { classTime, coverage, describeChange, isLow, markOf, parseStudents, parseTopics, postedOn, rosterFor, rosterOn, rotateFromMonday, shareText, summarise, weekday } from '../public/logic.js';

const S = (id, roll, odd = 0, extra = {}) => ({ id, roll, odd, name: '', active: 1, batch_id: 'b', ...extra });
const R = (kind, roster, absent, extra = {}) => ({ kind, roster, absent, remarks: {}, date: '2026-01-05', time: '10:00', topic: '', group_name: '', ...extra });

test('ranges, pasted names and mistakes in a student list', () => {
  assert.equal(parseStudents('1-77', 0).students.length, 77);
  assert.deepEqual(parseStudents('o1–O3', 1).students.map(s => s.roll), ['O1', 'O2', 'O3']);
  assert.deepEqual(parseStudents('1\tAsha Rao\n2, Ravi  K\n3', 0).students, [{ roll: '1', odd: 0, name: 'Asha Rao' }, { roll: '2', odd: 0, name: 'Ravi K' }, { roll: '3', odd: 0 }]);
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

test('topics pasted from Excel, and which were taught', () => {
  assert.deepEqual(parseTopics('Unit 1\tFever\n\tCough\n\nUnit 2\t"Pain"\nUnit 2\tPain'), [{ section: 'Unit 1', title: 'Fever' }, { section: 'Unit 1', title: 'Cough' }, { section: 'Unit 2', title: 'Pain' }]);
  assert.deepEqual(parseTopics('Fever\nCough'), [{ section: '', title: 'Fever' }, { section: '', title: 'Cough' }]);
  const table = parseTopics('Topic No\tTopic\tPoint No\tPoint\tPaper\tTerm\n1\tEye\t1A\tAnatomy\t1\t2\n\t\t1B\tPhysiology\t1\t2');
  assert.deepEqual(table, [{ section: '1. Eye (Paper 1, Term 2)', title: '1A. Anatomy' }, { section: '1. Eye (Paper 1, Term 2)', title: '1B. Physiology' }]);
  const c = coverage([{ id: 1, active: 1 }, { id: 2, active: 1 }, { id: 3, active: 0 }], [{ syllabus: [1], date: '2026-01-02' }, { syllabus: [1], date: '2026-01-01' }, {}]);
  assert.deepEqual(c.map(t => t.dates), [['2026-01-01', '2026-01-02'], []]);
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
