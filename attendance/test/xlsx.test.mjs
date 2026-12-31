import test from 'node:test';
import assert from 'node:assert/strict';
import { columnName, workbook } from '../public/xlsx.js';
import { excelRegister } from '../public/reports.js';

test('column names', () => assert.deepEqual([0, 25, 26, 701, 702].map(columnName), ['A', 'Z', 'AA', 'ZZ', 'AAA']));

test('text stays text and is escaped', () => {
  const file = new TextDecoder().decode(workbook([{ name: 'A/B', rows: [['=1+1', 'a<b & "c"\u0001']] }]));
  assert.ok(file.includes('<t xml:space="preserve">=1+1</t>'));
  assert.ok(file.includes('a&lt;b &amp; &quot;c&quot;</t>'));
  assert.ok(!file.includes('<f>'));
  assert.ok(file.includes('sheet name="A B"'));
});

test('the register has a sheet for theory, clinical and the class list', () => {
  const file = new TextDecoder().decode(excelRegister({
    department: 'Medicine', batch: '2022-23', from: '2026-01-01', to: '2026-01-31', low: 75,
    students: [{ id: 1, roll: '1', odd: 0, name: 'Asha', active: 1 }],
    registers: [{ kind: 'theory', roster: [1], absent: [1], remarks: { 1: 'ill' }, date: '2026-01-05', time: '10:00', topic: 'Fevers', group_name: '', teacher_name: 'T' }],
  }));
  for (const s of ['name="Theory"', 'name="Clinical"', 'name="Classes"', 'COUNTIF(C5:C5,"P")'.replace(/"/g, '&quot;'), '1: ill']) assert.ok(file.includes(s), s);
});
