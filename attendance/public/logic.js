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
 * Lines typed or pasted by the admin. Each line is a range ("1-77", "O1-O8"), or a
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

// ---------------------------------------------------------------- postings

/** Groups of a department that are posted on a date, with the posting that says so. */
export function postedOn(data, departmentId, date) {
  const found = [];
  for (const p of data.postings) {
    if (p.from_date > date || p.to_date < date) continue;
    const group = data.groups.find(g => g.id === p.group_id && g.active && g.department_id === departmentId);
    if (group && !found.some(f => f.group.id === group.id)) found.push({ group, posting: p });
  }
  return found.sort((a, b) => a.group.name.localeCompare(b.group.name));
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
  return out.join('. ');
}

export const classTitle = r => (r.kind === 'theory' ? 'Theory' : `Clinical${r.group_name ? `, ${r.group_name}` : ''}`);

/** The message shared after a class. Asterisks are WhatsApp's bold. */
export function shareText(register, { batch, department, students }) {
  const absent = sortStudents(register.absent.map(id => students.find(s => s.id === id)).filter(Boolean));
  return [
    `*Attendance: ${classTitle(register)}*`,
    `${batch}, ${department}`,
    `${showDate(register.date)}, ${register.time}`,
    ...(register.topic ? [`Topic: ${register.topic}`] : []),
    `Present: ${register.roster.length - register.absent.length} of ${register.roster.length}`,
    absent.length ? `*Absent (${absent.length}):* ${absent.map(s => s.roll).join(', ')}` : 'No one was absent.',
  ].join('\n');
}

export function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
