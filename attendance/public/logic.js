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
      const width = a.startsWith('0') ? a.length : 0; // 01-09 is 01, 02, …, not 1, 2, …
      for (let i = Number(a); i <= Number(b); i++) add(p1 + String(i).padStart(width, '0'));
      continue;
    }
    const one = /^([A-Za-z0-9][A-Za-z0-9/.-]{0,14})(?:[\t,;\s]+(.*))?$/.exec(line);
    if (!one || !/\d/.test(one[1])) { errors.push(`"${line.slice(0, 40)}" does not start with a roll number.`); continue; }
    const name = one[2]?.replace(/[\t\s]+/g, ' ').trim();
    add(one[1], name || undefined);
  }
  return { students: out, errors };
}

/** Pair numbers with their new ones, in order: ("01-09", "O1-O9") → [{id, roll}]. Throws if they do not fit. */
export function renumber(from, to, students) {
  const read = text => {
    const { students: rows, errors } = parseStudents(text.replace(/[,;]/g, '\n'), 0);
    if (errors.length) throw new Error(errors[0]);
    if (rows.some(r => r.name)) throw new Error('Type only numbers here, with commas between them.');
    return rows.map(r => r.roll);
  };
  const old = read(from);
  const next = read(to);
  if (old.length !== next.length) throw new Error(`The first box has ${old.length} and the second has ${next.length}. They must be equal.`);
  const ids = new Map(students.map(s => [s.roll, s.id]));
  const missing = old.filter(r => !ids.has(r));
  if (missing.length) throw new Error(`${missing.slice(0, 5).join(', ')} ${missing.length > 1 ? 'are' : 'is'} not in the list.`);
  return old.map((r, i) => ({ id: ids.get(r), roll: next[i] }));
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

/** Roll numbers of a group as they would be typed: "71-77, O1-O9". */
export function rangesOf(students) {
  const out = [];
  for (const s of sortStudents(students)) {
    const [, prefix, n] = /^(.*?)(\d+)$/.exec(s.roll) ?? [null, s.roll, ''];
    const last = out.at(-1);
    if (last && n && last.prefix === prefix && last.to === Number(n) - 1 && !/^0/.test(n)) last.to = Number(n);
    else out.push({ prefix, text: s.roll, from: Number(n), to: Number(n) });
  }
  return out.map(r => (r.to > r.from ? `${r.text}-${r.prefix}${r.to}` : r.text)).join(', ');
}

/** What looks odd in a roster but may be meant. groups: [{name, members, days}] */
export function rosterDoubts(groups, students, departments) {
  const clash = DAYS.flatMap((name, i) => groups.filter((g, n) => g.days[i + 1] && groups.findIndex(x => x.days[i + 1] === g.days[i + 1]) < n)
    .map(g => `${name}: two batches in ${departments.find(x => x.id === g.days[i + 1])?.name}`));
  const taken = new Set(groups.flatMap(g => g.members));
  const left = students.filter(s => !taken.has(s.id));
  const empty = groups.reduce((n, g) => n + DAYS.filter((_, i) => !g.days[i + 1]).length, 0);
  return [left.length && `${left.length} ${left.length > 1 ? 'students are' : 'student is'} in no clinical batch: ${rangesOf(left)}.`, empty && `${empty} ${empty > 1 ? 'boxes are' : 'box is'} blank.`, clash.length && `${clash.slice(0, 3).join('; ')}.`].filter(Boolean);
}

export const ROSTER_COLUMNS = ['Batch', 'Starts on', 'Time', 'Clinical batch', 'Roll numbers', ...DAYS];

/** "28-12-2026", "2026-12-28", "28 December 2026" or Excel's day number → ISO date, or null. Day comes before month. */
function dateFrom(text) {
  if (/^\d{5}(\.\d+)?$/.test(text)) return new Date((Math.floor(Number(text)) - 25569) * 86_400_000).toISOString().slice(0, 10);
  const t = text.replace(/(\d)(st|nd|rd|th)\b/i, '$1');
  let [, y, m, d] = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t) ?? [];
  if (!y) [, d, m, y] = /^(\d{1,2})[-/. ]+(\d{1,2}|[a-z]{3,9})[-/., ]+(\d{4})$/i.exec(t) ?? [];
  if (!y) return null;
  if (/[a-z]/i.test(m)) m = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m.slice(0, 3).toLowerCase()) + 1;
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const real = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(real.getTime()) && real.toISOString().startsWith(iso) ? iso : null;
}

/** "11:00", "9.00 to 11.00", "2 pm" or Excel's part of a day → "HH:MM" of the start, or null. */
function timeFrom(text) {
  if (/^0?\.\d+$/.test(text)) { const n = Math.round(Number(text) * 1440); return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; }
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*([ap]\.?m)?/i.exec(text);
  if (!m || (!m[2] && !m[3] && !/^\d{1,2}$/.test(text))) return null;
  const hour = m[3] ? (Number(m[1]) % 12) + (/^p/i.test(m[3]) ? 12 : 0) : Number(m[1]);
  return hour < 24 && Number(m[2] ?? 0) < 60 ? `${String(hour).padStart(2, '0')}:${m[2] ?? '00'}` : null;
}

// Departments are spelt in many ways (Kaya Chikitsa, Kaumarabhritya, Shalya Tantra): compare their consonants.
const bones = s => s.toLowerCase().replace(/[^bcdfgjklmnpqrstvwxyz]/g, '').replace(/(.)\1+/g, '$1');
const wordsOf = s => s.split(/[^A-Za-z]+/).filter(w => w && !/^(tantra|evam|avum|and|dept|department|of|opd)$/i.test(w));
function departmentFrom(text, departments) {
  const exact = departments.filter(d => d.name.trim().toLowerCase() === text.toLowerCase());
  const whole = departments.filter(d => bones(wordsOf(d.name).join('')) === bones(wordsOf(text).join('')));
  const keys = new Set(wordsOf(text).map(bones).filter(b => b.length > 2));
  const part = departments.filter(d => wordsOf(d.name).some(w => keys.has(bones(w))));
  return [exact, whole, part].find(found => found.length === 1)?.[0] ?? null; // two that fit: do not guess
}

const batchKey = s => s.replace(/(\d{4})\s*[-–/]\s*(?:\d{2})?(\d{2})\b/, '$1-$2').replace(/^batch\s+/i, '').trim().toLowerCase();

const yearOf = s => /(?:^|\D)(20\d{2})(?!\d)/.exec(s)?.[1];
/** The batch a file means: the same name, or the only one of that starting year. */
function batchFrom(text, batches) {
  const same = batches.filter(b => batchKey(b.name) === batchKey(text));
  const year = yearOf(text);
  const sameYear = batches.filter(b => year && yearOf(b.name) === year);
  return [same, sameYear].find(found => found.length === 1)?.[0] ?? null;
}

/**
 * A roster workbook → {rosters, errors, unknown, unmatched}. One row for each clinical batch, under ROSTER_COLUMNS.
 * `chosen` says which batch a name in the file means ({name: batch id}); names still unclear come back in `unmatched`.
 * Blank Batch, Starts on and Time repeat the row above. Nothing is returned for saving while there are errors.
 */
export function rosterFromSheets(sheets, data, chosen = {}) {
  const errors = [];
  const unmatched = new Set();
  const unknown = new Set();
  const tidy = c => String(c).replace(/\s+/g, ' ').trim();
  const key = c => tidy(c).toLowerCase();
  const isHead = r => r.some(c => key(c) === 'clinical batch') && r.some(c => key(c) === 'roll numbers');
  const sheet = sheets.find(rows => rows.some(isHead));
  if (!sheet) return { rosters: [], errors: [`No roster was found. The sheet needs these headings: ${ROSTER_COLUMNS.join(', ')}.`], unknown: [], unmatched: [] };
  const top = sheet.findIndex(isHead);
  const columns = ROSTER_COLUMNS.map(name => sheet[top].findIndex(c => key(c) === name.toLowerCase() || (DAYS.includes(name) && key(c) === name.slice(0, 3).toLowerCase())));
  const absent = ROSTER_COLUMNS.filter((_, i) => columns[i] < 0);
  if (absent.length) return { rosters: [], errors: [`These headings are missing: ${absent.join(', ')}.`], unknown: [], unmatched: [] };
  const departments = data.departments.filter(x => x.active);
  const found = new Map();
  let above = ['', '', ''];
  sheet.slice(top + 1).forEach((cells, n) => {
    const row = columns.map(c => tidy(cells[c] ?? ''));
    if (!row.some(Boolean)) return;
    above = above.map((v, i) => row[i] || v);
    const [batchName, startText, timeText] = above;
    const group = row[3].replace(/^(batch|group)\s+/i, '');
    const at = `${batchName || `Row ${top + n + 2}`}, ${group || 'a row without a clinical batch'}`;
    const wrong = message => errors.push(`${at}: ${message}`);
    if (!batchName) { wrong('the batch is missing.'); return; }
    const batches = data.batches.filter(b => b.active);
    const batch = batches.find(b => b.id === chosen[batchName]) ?? batchFrom(batchName, batches);
    if (!batch) { unmatched.add(batchName); return; }
    if (!group) { wrong('its name is missing.'); return; }
    const from_date = dateFrom(startText);
    const time = timeFrom(timeText);
    if (!from_date) { wrong(`the start date "${startText}" is not clear. Write it like 28-12-2026.`); return; }
    if (!time) { wrong(`the time "${timeText}" is not clear. Write it like 11:00.`); return; }
    const id = `${batch.id} ${from_date}`;
    if (!found.has(id)) {
      const mine = data.rosters.filter(r => r.batch_id === batch.id).sort((a, b) => b.from_date.localeCompare(a.from_date));
      const replaces = mine.find(r => r.from_date === from_date) ?? null;
      // A clinical batch keeps its id from roster to roster, so it stays the same group in registers.
      const ids = new Map([...mine].reverse().concat(replaces ?? []).flatMap(r => r.groups.map(g => [g.name.toLowerCase(), g.id])));
      found.set(id, { id: replaces?.id ?? newId(), batch, from_date, time, replaces, ids, taken: new Map(), groups: [] });
    }
    const roster = found.get(id);
    if (roster.time !== time) wrong(`its time differs from the other rows of ${batch.name}.`);
    if (roster.groups.some(g => g.name.toLowerCase() === group.toLowerCase())) { wrong('it is there twice.'); return; }

    const byRoll = new Map(data.students.filter(s => s.batch_id === batch.id && s.active).map(s => [s.roll, s.id]));
    // The printed roster may say 01 or OB 1 where the list says 1 or O1.
    const zeros = [...byRoll.keys()].some(r => /^0\d/.test(r));
    const idOf = roll => byRoll.get(roll) ?? byRoll.get(roll.replace(/^OB/, 'O')) ?? (zeros ? undefined : byRoll.get(roll.replace(/^0+(?=\d)/, '')));
    const members = [];
    if (/^\d{5,}(\.\d+)?$/.test(row[4])) wrong('Excel turned the roll numbers into a date. Write them like "1 to 14".');
    else if (!row[4]) wrong('the roll numbers are missing.');
    else {
      const text = row[4].replace(/\s*(?:\bto\b|[-–—])\s*/gi, '-').replace(/\b([A-Za-z]{1,3})[ .]+(?=\d)/g, '$1').replace(/\s*(?:[,;&]|\band\b)\s*/gi, '\n');
      const { students, errors: bad } = parseStudents(text, 0);
      bad.forEach(wrong);
      const missing = [];
      for (const { roll } of students) {
        const s = idOf(roll);
        if (!s) missing.push(roll);
        else if (roster.taken.has(s)) wrong(`${roll} is also in ${roster.taken.get(s)}.`);
        else { roster.taken.set(s, group); members.push(s); }
      }
      if (missing.length) wrong(`${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''} ${missing.length > 1 ? 'are' : 'is'} not in the student list.`);
    }
    const days = {};
    row.slice(5).forEach((cell, i) => {
      if (!cell || /^[-–—]+$/.test(cell)) return;
      const department = departmentFrom(cell, departments);
      if (department) days[i + 1] = department.id;
      else unknown.add(cell);
    });
    roster.groups.push({ id: roster.ids.get(group.toLowerCase()) ?? newId(), name: group, members, days });
  });
  if (!found.size && !errors.length && !unmatched.size) errors.push('The roster sheet has no rows.');
  const rosters = errors.length || unknown.size || unmatched.size ? [] : [...found.values()].map(({ ids, taken, ...r }) => ({
    ...r, doubts: rosterDoubts(r.groups, data.students.filter(s => s.batch_id === r.batch.id && s.active), data.departments),
  }));
  return { rosters, errors, unknown: [...unknown], unmatched: [...unmatched] };
}

/** What an AI (or a colleague) needs to fill the roster sheet. Roll numbers only, never names. */
export function rosterInstructions(data) {
  const list = b => rangesOf(data.students.filter(s => s.batch_id === b.id && s.active));
  return [
    'How to fill the "Roster" sheet from a clinical posting timetable',
    'Write one row for each clinical batch (A, B, C...) of each student batch. Keep the headings exactly as they are and return the file as .xlsx.',
    'Batch: one of these, exactly: ' + data.batches.filter(b => b.active).map(b => `${b.name} (roll numbers ${list(b) || 'not added yet'})`).join('; '),
    'Starts on: the first day of the roster, as day-month-year, for example 28-12-2026.',
    'Time: when the clinical posting starts, in 24 hours, for example 11:00. Not the theory timetable.',
    'Clinical batch: its name only, for example A.',
    'Roll numbers: as printed, for example 1-16. Write odd-batch students as in the list above, for example 71-77, O1-O9. Keep this column as text.',
    'Monday to Saturday: the department that clinical batch attends that day, one of: ' + data.departments.filter(x => x.active).map(x => x.name).join(', '),
    'Copy every box from the timetable. If a box cannot be read, leave it blank. Do not guess, and do not work it out from the pattern.',
    'Do not copy the names of teachers or students.',
  ];
}

// ---------------------------------------------------------------- syllabus

const HEADINGS = {
  'topic no': 'topicNo', topic: 'topic', 'point no': 'pointNo', point: 'point', paper: 'paper', term: 'term',
  type: 'kind', 'session type': 'kind', 'session no': 'code', 'session title': 'title', points: 'points', hours: 'hours',
};
/** Session types, and the hours one class of each counts for. */
export const SESSIONS = { LH: { name: 'Lecture', unit: 1 }, NLHT: { name: 'Non-lecture theory', unit: 1 }, NLHP: { name: 'Non-lecture practical', unit: 2 } };

/**
 * Rows of a syllabus sheet → {named, sessions, topics, errors}.
 * Points sheet: headings Topic and Point (Topic No, Point No, Paper and Term are optional).
 * Sessions sheet: headings Topic, Type, Session No, Session title and Hours (Points as well).
 * Without headings: unit, then topic, or just a topic. Blank units repeat the one above, as merged cells do.
 */
export function topicsFromRows(rows) {
  const clean = rows.map((r, i) => ({ at: i + 1, cells: r.map(c => String(c).replace(/\s+/g, ' ').trim()) })).filter(r => r.cells.some(Boolean));
  const head = (clean[0]?.cells ?? []).map(c => HEADINGS[c.toLowerCase().replace(/[.:]/g, '')]);
  const sessions = ['topic', 'kind', 'code', 'title'].every(k => head.includes(k));
  const named = sessions || (head.includes('topic') && head.includes('point'));
  const topics = [];
  const errors = [];
  const seen = new Set();
  let section = '';
  for (const { at, cells: row } of named ? clean.slice(1) : clean) {
    let t;
    if (named) {
      const c = Object.fromEntries(head.map((k, i) => [k, row[i] ?? '']));
      const { paper = '', term = '' } = c;
      const where = [paper && `Paper ${paper}`, term && `Term ${term}`].filter(Boolean).join(', ');
      if (c.topic) section = `${c.topicNo ? `${c.topicNo}. ` : ''}${c.topic}${where ? ` (${where})` : ''}`;
      if (sessions) {
        const kind = c.kind.toUpperCase();
        if (!SESSIONS[kind]) errors.push(`Row ${at}: the type is LH, NLHT or NLHP.`);
        if (!c.code || !c.title) errors.push(`Row ${at}: the session number or title is missing.`);
        if (!c.hours || !(Number(c.hours) >= 0 && Number(c.hours) <= 100)) errors.push(`Row ${at}: the hours are missing or not a number.`);
        t = { section, title: `${c.code} · ${c.title}`, kind, code: c.code, hours: Number(c.hours), points: (c.points ?? '').split(/[,;]/).map(p => p.trim().toUpperCase()).filter(Boolean), paper, term };
      } else t = { section, title: c.point && `${c.pointNo ? `${c.pointNo}. ` : ''}${c.point}`, code: c.pointNo ?? '', paper, term };
    } else {
      if (row.length > 1 && row[0]) section = row[0];
      t = { section, title: row.length > 1 ? row.slice(1).filter(Boolean).join(', ') : row[0] };
    }
    const key = JSON.stringify(sessions ? t.code : [section, t.title]);
    if (sessions && seen.has(key)) errors.push(`Row ${at}: ${t.code} is there twice.`);
    if (t.title && !seen.has(key)) { seen.add(key); topics.push(t); }
  }
  return { named, sessions, topics, errors };
}

/** A whole workbook: its points sheet and its sessions sheet together. */
export function syllabusFromSheets(sheets) {
  const read = sheets.map(topicsFromRows);
  const points = read.find(s => s.named && !s.sessions)?.topics ?? [];
  const sessions = read.find(s => s.sessions);
  if (!points.length && !sessions) return { topics: read[0]?.topics ?? [], errors: [] };
  const known = new Set(points.map(p => p.code.toUpperCase()));
  const unknown = points.length ? (sessions?.topics ?? []).flatMap(s => s.points.filter(p => !known.has(p)).map(p => `${s.code}: there is no point ${p}.`)) : [];
  return { topics: [...points, ...(sessions?.topics ?? [])], errors: [...(sessions?.errors ?? []), ...unknown] };
}

/** The same, from cells copied in Excel: tabs between columns. */
export const parseTopics = text => topicsFromRows(text.split(/\r?\n/).map(l => l.split('\t').map(c => c.replace(/^"|"$/g, '')))).topics;

export const ownerOf = r => (r.subject_id ? `s:${r.subject_id}` : `d:${r.department_id}`);

/** Numbered rows in the order of their numbers, after any without one. */
export function sortSyllabus(list) {
  const natural = new Intl.Collator('en', { numeric: true }).compare;
  return [...list].sort((a, b) => Boolean(a.code) - Boolean(b.code) || (a.code ? natural(a.section, b.section) || natural(a.code, b.code) : a.id - b.id));
}

/** What a register covered, as lines of text. */
export function coveredLines(syllabus, register) {
  const covered = syllabus.filter(t => register.syllabus?.includes(t.id));
  const titles = list => list.map(t => t.title).join('; ');
  const sessions = covered.filter(t => t.kind);
  const points = covered.filter(t => !t.kind);
  return [sessions.length && `Session: ${titles(sessions)}`, points.length && `${sessions.length ? 'Points' : 'Syllabus'}: ${titles(points)}`].filter(Boolean);
}

/**
 * Hours done for each session. A class counts one hour (a practical two), up to the hours allotted.
 * A practical is taken by each clinical batch separately: `done` is what every batch has completed,
 * and `groups` is each batch's own hours. A practical taken with the whole batch counts for all.
 */
export function sessionProgress(syllabus, registers, groupNames) {
  return syllabus.filter(t => t.kind).map(s => {
    const taken = registers.filter(r => r.syllabus?.includes(s.id));
    const unit = SESSIONS[s.kind].unit;
    const of = list => ({ hours: Math.min(s.hours, list.length * unit), full: list.length > 0 && list.length * unit >= s.hours });
    const split = s.kind === 'NLHP' && groupNames.length > 0;
    const parts = split ? groupNames.map(name => [name, of(taken.filter(r => !r.group_name || r.group_name === name))]) : [['', of(taken)]];
    return {
      ...s, dates: [...new Set(taken.map(r => r.date))].sort(), teachers: [...new Set(taken.map(r => r.teacher_name))],
      done: Math.min(...parts.map(([, p]) => p.hours)),
      groups: split ? Object.fromEntries(parts.map(([name, p]) => [name, p.hours])) : null,
      finished: split ? parts.filter(([, p]) => p.full).map(([name]) => name) : [],
      status: parts.every(([, p]) => p.full) ? 'Done' : taken.length ? 'Partly' : 'Pending',
    };
  }).filter(s => s.active || s.dates.length);
}

/** Rows of hours for the report: each paper, term and type, then totals, then each clinical batch's practicals. */
export function hoursSummary(progress) {
  const row = (paper, term, kind, list, hours = s => s.done) => {
    const allotted = list.reduce((n, s) => n + s.hours, 0);
    const done = list.reduce((n, s) => n + hours(s), 0);
    return { paper, term, kind, sessions: list.length, allotted, done, percent: allotted ? done / allotted : null };
  };
  const kinds = Object.keys(SESSIONS);
  const groups = Object.keys(progress.find(s => s.groups)?.groups ?? {});
  const practical = progress.filter(s => s.groups);
  const terms = [...new Map(progress.map(s => [`${s.paper}|${s.term}`, s])).values()].sort((a, b) => `${a.paper}|${a.term}`.localeCompare(`${b.paper}|${b.term}`, 'en', { numeric: true }));
  const some = r => r.sessions;
  return {
    terms: terms.flatMap(t => kinds.map(k => row(t.paper, t.term, k, progress.filter(s => s.paper === t.paper && s.term === t.term && s.kind === k))).filter(some)),
    totals: [...kinds.map(k => row('All', 'All', k, progress.filter(s => s.kind === k))).filter(some), row('All', 'All', 'Total', progress)],
    groups: groups.map(g => row('All', 'All', `NLHP, batch ${g}`, practical, s => s.groups[g])),
  };
}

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
  const absent = sortStudents(register.absent.map(id => students.find(s => s.id === id)).filter(Boolean));
  return [
    `*Attendance: ${classTitle(register)}*`,
    `${batch}, ${department}`,
    `${showDate(register.date)}, ${register.time}`,
    ...(register.topic ? [`Topic: ${register.topic}`] : []),
    ...coveredLines(syllabus, register),
    `Present: ${register.roster.length - register.absent.length} of ${register.roster.length}`,
    absent.length ? `*Absent (${absent.length}):* ${absent.map(s => s.roll).join(', ')}` : 'No one was absent.',
  ].join('\n');
}

export function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
