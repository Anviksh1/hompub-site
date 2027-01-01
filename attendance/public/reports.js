// Turns registers into the Excel workbook and the printed (PDF) register.

import { chunk, classTitle, coverage, hoursSummary, isLow, markOf, SESSIONS, sessionProgress, sortStudents, shortDate, showDate, summarise, takenBy } from './logic.js';
import { columnName, workbook } from './xlsx.js';

const KINDS = [['theory', 'Theory'], ['clinical', 'Clinical']];

/** ctx: {department, batch, from, to, low, students, registers, syllabus, groups} — groups: the batch's clinical batches, by name */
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
  const taught = (r, session) => (ctx.syllabus ?? []).filter(t => Boolean(t.kind) === session && r.syllabus?.includes(t.id)).map(t => t.title).join('; ');
  const rollOf = new Map(ctx.students.map(s => [s.id, s]));
  sheets.push({
    name: 'Classes',
    widths: [13, 8, 28, 40, 50, 50, 30, 9, 9, 40, 50],
    freeze: { columns: 0, rows: 1 },
    rows: [
      ['Date', 'Time', 'Class', 'Topic', 'Sessions', 'Syllabus points', 'Taken by', 'Present', 'Absent', 'Absent roll numbers', 'Remarks'].map(v => ({ v, s: 'head' })),
      ...ctx.registers.map(r => {
        const absent = sortStudents(r.absent.map(id => rollOf.get(id)).filter(Boolean));
        return [showDate(r.date), r.time, classTitle(r), r.topic, taught(r, true), taught(r, false), takenBy(r), r.roster.length - r.absent.length, r.absent.length,
          absent.map(s => s.roll).join(', '), absent.filter(s => r.remarks[s.id]).map(s => `${s.roll}: ${r.remarks[s.id]}`).join('; ')];
      }),
    ],
  });
  const progress = sessionProgress(ctx.syllabus ?? [], ctx.registers, ctx.groups ?? []);
  if (progress.length) {
    const { terms, totals, groups } = hoursSummary(progress);
    const line = bold => r => [r.paper, r.term, r.kind, r.sessions, r.allotted, r.done].map(v => ({ v, s: bold ? 'bold' : 'center' })).concat(r.percent === null ? [] : { v: r.percent, s: 'percent' });
    sheets.push({
      name: 'Syllabus summary', widths: [10, 10, 18, 11, 15, 12, 10], freeze: { columns: 0, rows: 4 },
      rows: [[{ v: 'Syllabus completion', s: 'title' }], [where], [], ['Paper', 'Term', 'Type', 'Sessions', 'Hours allotted', 'Hours done', 'Percent'].map(v => ({ v, s: 'head' })),
        ...terms.map(line(false)), ...totals.map(line(true)), ...(groups.length ? [[], ['NLHP above counts only what every clinical batch has completed. Each batch on its own:'], ...groups.map(line(false))] : [])],
    }, {
      name: 'Session-wise', widths: [40, 9, 12, 60, 24, 9, 9, 10, 10, 30, 30, 22], freeze: { columns: 0, rows: 1 },
      rows: [['Topic', 'Type', 'Session no.', 'Session', 'Points', 'Paper', 'Term', 'Hours allotted', 'Hours done', 'Dates', 'Teacher', 'Status'].map(v => ({ v, s: 'head' })),
        ...progress.map(s => [s.section, s.kind, s.code, s.title.replace(`${s.code} · `, ''), s.points.join(', '), s.paper, s.term, { v: s.hours, s: 'center' }, { v: s.done, s: 'center' },
          s.dates.map(showDate).join(', '), s.teachers.join(', '), s.status === 'Partly' && s.finished.length ? `Partly (done: ${s.finished.join(', ')})` : s.status])],
    });
  }
  const topics = coverage((ctx.syllabus ?? []).filter(t => !t.kind), ctx.registers);
  if (topics.length) {
    sheets.push({
      name: progress.length ? 'Point-wise' : 'Syllabus', widths: [30, 70, 12, 40], freeze: { columns: 0, rows: 1 },
      rows: [['Unit', 'Topic', 'Covered', 'Dates'].map(v => ({ v, s: 'head' })), ...topics.map(t => [t.section, t.title, { v: t.dates.length ? 'Yes' : 'Pending', s: 'center' }, t.dates.map(showDate).join(', ')])],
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
  const progress = sessionProgress(ctx.syllabus ?? [], ctx.registers, ctx.groups ?? []);
  if (progress.some(s => s.dates.length)) {
    const { terms, totals, groups } = hoursSummary(progress);
    pages.push(h('section', { class: 'print-page' },
      h('h1', {}, 'Syllabus completion'),
      h('p', {}, `${ctx.batch} · ${ctx.department} · ${showDate(ctx.from)} to ${showDate(ctx.to)}`),
      h('table', {},
        h('thead', {}, h('tr', {}, ['Paper', 'Term', 'Type', 'Sessions', 'Hours allotted', 'Hours done', '%'].map(x => h('th', {}, x)))),
        h('tbody', {}, [...terms, ...totals, ...groups].map(r => h('tr', {}, [r.paper, r.term, r.kind, r.sessions, r.allotted, r.done, r.percent === null ? '' : (r.percent * 100).toFixed(1)].map(x => h('td', {}, x)))))),
      h('p', {}, Object.entries(SESSIONS).map(([k, s]) => `${k}: ${s.name.toLowerCase()}`).join('; '), groups.length ? '. NLHP counts only what every clinical batch has completed; each batch is listed below the total.' : '.'),
      h('div', { class: 'signatures' }, h('span', {}, 'Teacher'), h('span', {}, 'Head of Department'), h('span', {}, 'Principal'))));
  }
  pages.forEach((p, i) => p.append(h('p', { class: 'page-number' }, `Page ${i + 1} of ${pages.length}`)));
  return pages;
}
