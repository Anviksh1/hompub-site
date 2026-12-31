import test from 'node:test';
import assert from 'node:assert/strict';
import { classTime, describeChange, isLow, markOf, parseStudents, postedOn, rosterFor, shareText, summarise } from '../public/logic.js';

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

test('the posted group changes with the date, first and last day included', () => {
  const data = {
    groups: [{ id: 'A', name: 'A', active: 1, department_id: 'd' }, { id: 'B', name: 'B', active: 1, department_id: 'd' }, { id: 'C', name: 'C', active: 1, department_id: 'other' }],
    postings: [{ group_id: 'A', from_date: '2026-01-01', to_date: '2026-01-15' }, { group_id: 'B', from_date: '2026-01-16', to_date: '2026-01-31' }, { group_id: 'C', from_date: '2026-01-01', to_date: '2026-12-31' }],
  };
  const on = date => postedOn(data, 'd', date).map(p => p.group.id).join();
  assert.equal(on('2026-01-01'), 'A');
  assert.equal(on('2026-01-15'), 'A');
  assert.equal(on('2026-01-16'), 'B');
  assert.equal(on('2026-02-01'), '');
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
