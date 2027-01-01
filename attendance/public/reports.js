// Turns registers into the Excel workbook and the printed (PDF) register.

import { chunk, classTitle, coverage, isLow, markOf, sortStudents, shortDate, showDate, summarise, takenBy } from './logic.js';
import { columnName, workbook } from './xlsx.js';

const KINDS = [['theory', 'Theory'], ['clinical', 'Clinical']];

/** ctx: {department, batch, from, to, low, students, registers, syllabus} */
export function excelRegister(ctx) {
  const summary = summarise(ctx.students, ctx.registers);
  const where = `${ctx.batch}, ${ctx.department}, ${showDate(ctx.from)} to ${showDate(ctx.to)}`;
  const first = 4; // rows before the first student: title, where, blank, header
  const sheets = KINDS.map(([kind, label]) => {
    const classes = ctx.registers.filter(r => r.kind === kind);
    const n = classes.length;
    const listed = summary.filter(row => row[kind].held); // clinical: only students who had a class
    const lastDate = columnName(1 + Math.max(1, n));
    const rows = [
      [{ v: `${label} attendance`, s: 'title' }],
      [where],
      [],
      ['Roll no.', 'Name', ...classes.map(r => `${shortDate(r.date)}\n${r.time}`), 'Held', 'Present', 'Percent'].map(v => ({ v, s: 'head' })),
    ];
    listed.forEach((row, i) => {
      const at = first + i + 1;
      const t = row[kind];
      const range = `C${at}:${lastDate}${at}`;
      const held = columnName(2 + n) + at;
      const present = columnName(3 + n) + at;
      rows.push([
        { v: row.student.roll, s: 'center' },
        row.student.name,
        ...classes.map(r => { const m = markOf(r, row.student.id); return m && { v: m, s: m === 'A' ? 'absent' : 'center' }; }),
        { v: t.held, s: 'center', f: n ? `COUNTIF(${range},"P")+COUNTIF(${range},"A")` : undefined },
        { v: t.present, s: 'center', f: n ? `COUNTIF(${range},"P")` : undefined },
        t.held ? { v: t.present / t.held, s: isLow(t, ctx.low) ? 'low' : 'percent', f: `IF(${held}=0,"",${present}/${held})` } : null,
      ]);
    });
    if (n) {
      const last = first + listed.length;
      rows.push([null, { v: 'Present', s: 'bold' }, ...classes.map((r, i) => {
        const c = columnName(2 + i);
        return { v: r.roster.length - r.absent.length, s: 'bold', f: `COUNTIF(${c}${first + 1}:${c}${last},"P")` };
      })]);
    }
    return { name: label, rows, widths: [10, 26, ...classes.map(() => 8), 8, 9, 9], freeze: { columns: 2, rows: first } };
  });
  const rollOf = new Map(ctx.students.map(s => [s.id, s]));
  sheets.push({
    name: 'Classes',
    widths: [13, 8, 28, 40, 40, 30, 9, 9, 40, 50],
    freeze: { columns: 0, rows: 1 },
    rows: [
      ['Date', 'Time', 'Class', 'Topic', 'Syllabus topics', 'Taken by', 'Present', 'Absent', 'Absent roll numbers', 'Remarks'].map(v => ({ v, s: 'head' })),
      ...ctx.registers.map(r => {
        const absent = sortStudents(r.absent.map(id => rollOf.get(id)).filter(Boolean));
        return [showDate(r.date), r.time, classTitle(r), r.topic, (ctx.syllabus ?? []).filter(t => r.syllabus?.includes(t.id)).map(t => t.title).join('; '), takenBy(r), r.roster.length - r.absent.length, r.absent.length,
          absent.map(s => s.roll).join(', '), absent.filter(s => r.remarks[s.id]).map(s => `${s.roll}: ${r.remarks[s.id]}`).join('; ')];
      }),
    ],
  });
  const topics = coverage(ctx.syllabus ?? [], ctx.registers);
  if (topics.length) {
    sheets.push({
      name: 'Syllabus', widths: [30, 70, 12, 40], freeze: { columns: 0, rows: 1 },
      rows: [['Unit', 'Topic', 'Covered', 'Dates'].map(v => ({ v, s: 'head' })), ...topics.map(t => [t.section, t.title, { v: t.dates.length ? 'Yes' : 'No', s: 'center' }, t.dates.map(showDate).join(', ')])],
    });
  }
  return workbook(sheets);
}

const DATES_PER_PAGE = 26;
const ROWS_PER_PAGE = 30;

/** A4 landscape pages for the print dialog. `h` is the page's element helper. */
export function printPages(ctx, h) {
  const summary = summarise(ctx.students, ctx.registers);
  const pages = [];
  for (const [kind, label] of KINDS) {
    const classes = ctx.registers.filter(r => r.kind === kind);
    if (!classes.length) continue;
    const dateChunks = chunk(classes, DATES_PER_PAGE);
    dateChunks.forEach((dates, d) => {
      const lastDates = d === dateChunks.length - 1; // totals go beside the last dates only
      for (const rows of chunk(summary.filter(row => row[kind].held), ROWS_PER_PAGE)) {
        pages.push(h('section', { class: 'print-page' },
          h('h1', {}, `${label} attendance register`),
          h('p', {}, `${ctx.batch} · ${ctx.department} · ${showDate(ctx.from)} to ${showDate(ctx.to)}`),
          h('table', {},
            h('thead', {}, h('tr', {},
              h('th', {}, 'Roll'), h('th', { class: 'name' }, 'Name'),
              dates.map(r => h('th', { class: 'date' }, h('span', {}, shortDate(r.date)), h('span', {}, r.time))),
              lastDates && [h('th', {}, 'Held'), h('th', {}, 'Present'), h('th', {}, '%')])),
            h('tbody', {}, rows.map(row => h('tr', {},
              h('td', {}, row.student.roll), h('td', { class: 'name' }, row.student.name),
              dates.map(r => { const m = markOf(r, row.student.id); return h('td', { class: m === 'A' ? 'absent' : '' }, m); }),
              lastDates && [h('td', {}, row[kind].held), h('td', {}, row[kind].present),
                h('td', { class: isLow(row[kind], ctx.low) ? 'low' : '' }, row[kind].percent ?? '')])))),
          h('div', { class: 'signatures' }, h('span', {}, 'Teacher'), h('span', {}, 'Head of Department'), h('span', {}, 'Principal'))));
      }
    });
  }
  pages.forEach((p, i) => p.append(h('p', { class: 'page-number' }, `Page ${i + 1} of ${pages.length}`)));
  return pages;
}
