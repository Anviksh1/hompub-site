// Pure functions shared by the page and the tests. No DOM, no network.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = n => String(n).padStart(2, '0');

/** The date on this device's clock, 'YYYY-MM-DD'. */
export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** The nearest hour, which is when classes usually start. */
export function classTime(d = new Date()) {
  return `${pad(d.getMinutes() > 45 ? Math.min(23, d.getHours() + 1) : d.getHours())}:00`;
}
export const showDate = iso => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
export const shortDate = iso => `${iso.slice(8)} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
export const newId = () => crypto.randomUUID();

// ---------------------------------------------------------------- students

/** Regular students first, then the odd batch, each in number order. */
export function sortStudents(list) {
  return [...list].sort((a, b) => a.odd - b.odd || a.roll.localeCompare(b.roll, 'en', { numeric: true }));
}

/**
 * Lines typed or pasted by the admin. Each line is a range ("1-77", "O1-O9"), or a
 * roll number with an optional name, separated by a tab, comma or space.
 */
export function parseStudents(text, odd) {
  const out = [];
  const errors = [];
  const seen = new Set();
  const add = (roll, name) => {
    roll = roll.toUpperCase();
    if (seen.has(roll)) { errors.push(`${roll} appears twice.`); return; }
    seen.add(roll);
    out.push(name === undefined ? { roll, odd } : { roll, odd, name });
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const range = /^([A-Za-z]*)(\d{1,4})\s*[-–]\s*([A-Za-z]*)(\d{1,4})$/.exec(line);
    if (range) {
      const [, p1, a, p2, b] = range;
      const n = Number(b) - Number(a);
      if ((p2 && p2.toUpperCase() !== p1.toUpperCase()) || n < 0 || n > 499) { errors.push(`"${line}" is not a valid range.`); continue; }
      for (let i = Number(a); i <= Number(b); i++) add(p1 + i);
      continue;
    }
    const one = /^([A-Za-z0-9][A-Za-z0-9/.-]{0,14})(?:[\t,;\s]+(.*))?$/.exec(line);
    if (!one || !/\d/.test(one[1])) { errors.push(`"${line.slice(0, 40)}" does not start with a roll number.`); continue; }
    const name = one[2]?.replace(/[\t\s]+/g, ' ').trim();
    add(one[1], name || undefined);
  }
  return { students: out, errors };
}

// ----------------------------------------------------------------- rosters

export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** 1 = Monday … 6 = Saturday, 0 = Sunday: the keys of a group's `days`. */
export const weekday = iso => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** The roster a batch follows on a date: the one that started last. */
export function rosterOn(data, batchId, date) {
  return data.rosters.filter(r => r.batch_id === batchId && r.from_date <= date).sort((a, b) => b.from_date.localeCompare(a.from_date))[0] ?? null;
}

/** Groups that attend a department on a date, earliest first. */
export function postedOn(data, departmentId, date) {
  return data.batches.filter(b => b.active).flatMap(batch => {
    const roster = rosterOn(data, batch.id, date);
    return (roster?.groups ?? []).filter(g => g.days[weekday(date)] === departmentId).map(group => ({ batch, roster, group }));
  }).sort((a, b) => a.roster.time.localeCompare(b.roster.time) || a.batch.name.localeCompare(b.batch.name));
}

/** Monday's row decides the week when every group moves one department on each day. */
export function rotateFromMonday(groups) {
  return groups.map((g, i) => ({
    ...g, days: Object.fromEntries(DAYS.map((_, d) => [d + 1, groups[(i + d) % groups.length].days[1]]).filter(([, department]) => department)),
  }));
}

// ---------------------------------------------------------------- syllabus

const HEADINGS = { 'topic no': 'topicNo', topic: 'topic', 'point no': 'pointNo', point: 'point', paper: 'paper', term: 'term' };

/**
 * Rows of a syllabus sheet → [{section, title}].
 * With a heading row naming Topic and Point (Topic No, Point No, Paper and Term are optional),
 * each point is a title under its topic. Otherwise: unit, then topic, or just a topic.
 * Blank units repeat the one above, as merged cells do.
 */
export function topicsFromRows(rows) {
  const clean = rows.map(r => r.map(c => String(c).replace(/\s+/g, ' ').trim())).filter(r => r.some(Boolean));
  const head = (clean[0] ?? []).map(c => HEADINGS[c.toLowerCase().replace(/[.:]/g, '')]);
  const named = head.includes('topic') && head.includes('point');
  const out = [];
  const seen = new Set();
  let section = '';
  for (const row of named ? clean.slice(1) : clean) {
    let title;
    if (named) {
      const c = Object.fromEntries(head.map((k, i) => [k, row[i] ?? '']));
      const where = [c.paper && `Paper ${c.paper}`, c.term && `Term ${c.term}`].filter(Boolean).join(', ');
      if (c.topic) section = `${c.topicNo ? `${c.topicNo}. ` : ''}${c.topic}${where ? ` (${where})` : ''}`;
      title = c.point && `${c.pointNo ? `${c.pointNo}. ` : ''}${c.point}`;
    } else {
      if (row.length > 1 && row[0]) section = row[0];
      title = row.length > 1 ? row.slice(1).filter(Boolean).join(', ') : row[0];
    }
    const key = JSON.stringify([section, title]);
    if (title && !seen.has(key)) { seen.add(key); out.push({ section, title }); }
  }
  return { named, topics: out };
}

/** The same, from cells copied in Excel: tabs between columns. */
export const parseTopics = text => topicsFromRows(text.split(/\r?\n/).map(l => l.split('\t').map(c => c.replace(/^"|"$/g, '')))).topics;

export const ownerOf = r => (r.subject_id ? `s:${r.subject_id}` : `d:${r.department_id}`);

/** Each topic with the dates it was taught, for the registers given. */
export function coverage(topics, registers) {
  return topics.map(t => ({ ...t, dates: [...new Set(registers.filter(r => r.syllabus?.includes(t.id)).map(r => r.date))].sort() })).filter(t => t.active || t.dates.length);
}

/** Active students for a new register: the group's members, or the whole batch. */
export function rosterFor(data, batchId, group) {
  const members = group && new Set(group.members);
  return sortStudents(data.students.filter(s => s.batch_id === batchId && s.active && (!members || members.has(s.id))));
}

// ----------------------------------------------------------------- reports

export const percent = (present, held) => (held ? Math.round((present / held) * 1000) / 10 : null);

/** Compared before rounding, so 74.96% is below 75% even though it is shown as 75%. */
export const isLow = (t, limit) => t.held > 0 && t.present * 100 < limit * t.held;

/** Per student: theory and clinical classes held (only those they were listed for) and attended. */
export function summarise(students, registers) {
  const rows = new Map(students.map(s => [s.id, { student: s, theory: { held: 0, present: 0 }, clinical: { held: 0, present: 0 } }]));
  for (const r of registers) {
    const absent = new Set(r.absent);
    for (const id of r.roster) {
      const row = rows.get(id);
      if (!row) continue;
      row[r.kind].held++;
      if (!absent.has(id)) row[r.kind].present++;
    }
  }
  const out = [];
  for (const s of sortStudents(students)) {
    const row = rows.get(s.id);
    if (!s.active && !row.theory.held && !row.clinical.held) continue;
    for (const k of ['theory', 'clinical']) row[k].percent = percent(row[k].present, row[k].held);
    out.push(row);
  }
  return out;
}

/** 'P', 'A', or '' when the student was not on that register. */
export function markOf(register, studentId) {
  if (!register.roster.includes(studentId)) return '';
  return register.absent.includes(studentId) ? 'A' : 'P';
}

/** What changed between two versions of a register, in words. */
export function describeChange(before, after, rollOf) {
  const out = [];
  const nowPresent = before.absent.filter(id => !after.absent.includes(id));
  const nowAbsent = after.absent.filter(id => !before.absent.includes(id));
  if (nowPresent.length) out.push(`Absent to present: ${nowPresent.map(rollOf).join(', ')}`);
  if (nowAbsent.length) out.push(`Present to absent: ${nowAbsent.map(rollOf).join(', ')}`);
  if (before.date !== after.date || before.time !== after.time) out.push(`Was ${showDate(before.date)}, ${before.time}`);
  if (before.topic !== after.topic) out.push(`Topic was "${before.topic || 'blank'}"`);
  if (JSON.stringify(before.remarks) !== JSON.stringify(after.remarks)) out.push('Remarks changed');
  if (before.syllabus && JSON.stringify(before.syllabus) !== JSON.stringify(after.syllabus)) out.push('Syllabus topics changed');
  return out.join('. ');
}

export const classTitle = r => (r.kind === 'theory' ? `Theory${r.subject_name ? `, ${r.subject_name}` : ''}` : `Clinical${r.group_name ? `, batch ${r.group_name.replace(/^(batch|group) /i, '')}` : ''}`);
export const takenBy = r => `${r.teacher_name}${r.entered_name ? `, entered by ${r.entered_name}` : ''}`;

/** The message shared after a class. Asterisks are WhatsApp's bold. */
export function shareText(register, { batch, department, students, syllabus = [] }) {
  const covered = syllabus.filter(t => register.syllabus?.includes(t.id)).map(t => t.title);
  const absent = sortStudents(register.absent.map(id => students.find(s => s.id === id)).filter(Boolean));
  return [
    `*Attendance: ${classTitle(register)}*`,
    `${batch}, ${department}`,
    `${showDate(register.date)}, ${register.time}`,
    ...(register.topic ? [`Topic: ${register.topic}`] : []),
    ...(covered.length ? [`Syllabus: ${covered.join('; ')}`] : []),
    `Present: ${register.roster.length - register.absent.length} of ${register.roster.length}`,
    absent.length ? `*Absent (${absent.length}):* ${absent.map(s => s.roll).join(', ')}` : 'No one was absent.',
  ].join('\n');
}

export function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
