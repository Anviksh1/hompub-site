// The page: screens, navigation and forms. Text is only ever set as text (h()), never as HTML.

import {
  DAYS, chunk, classTime, classTitle, coverage, coveredLines, describeChange, hoursSummary, isLow, localDate, newId, ownerOf, parseStudents, parseTopics, postedOn, rangesOf, renumber, rosterDoubts, rosterFor, rosterFromSheets, rosterInstructions,
  ROSTER_COLUMNS, rosterOn, rotateFromMonday, SESSIONS, sessionProgress, shareText, showDate, sortStudents, summarise, syllabusFromSheets, takenBy, weekday,
} from './logic.js';
import { api, store } from './store.js';
import { readSheets } from './xlsx-read.js';
import { workbook } from './xlsx.js';
import { excelRegister, printPages } from './reports.js';

const app = document.getElementById('app');

// ---------------------------------------------------------------- helpers

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k === 'class' ? 'class' : k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false && c !== ''));
  return el;
}

let toastTimer;
let toastAt = 0;
const hideToast = () => document.getElementById('toast').classList.remove('show');
function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastAt = Date.now();
  toastTimer = setTimeout(hideToast, 4500);
}

const data = () => store.data;
const byId = (list, id) => list.find(x => x.id === id);
const active = list => list.filter(x => x.active);
const nameOf = (list, id) => byId(list, id)?.name ?? '';
const go = hash => { if (location.hash === hash) render(); else location.hash = hash; };
/** Mirrors the server's rule: an admin, the teacher, or the operator who entered it, for 24 hours. */
const myRegister = r => store.me.admin || r.waiting || (store.me.deo ? r.entered_by === store.me.id && Date.now() - r.created_at < 86_400_000 : r.teacher_id === store.me.id);

const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint && h('small', {}, hint));
const select = (options, value, onchange) => h('select', { onchange: e => onchange?.(e.target.value) },
  options.map(([v, label]) => h('option', { value: v, selected: v === value }, label)));
const button = (label, onclick, cls = '') => h('button', { type: 'button', class: `btn ${cls}`, onclick }, label);
const link = (label, hash, cls = '') => h('a', { class: `btn ${cls}`, href: hash }, label);

/** A form that shows the server's refusal beside its button and cannot be sent twice. */
function form(label, submit, ...children) {
  const error = h('p', { class: 'error', role: 'alert' });
  const send = h('button', { class: 'btn primary', type: 'submit' }, label);
  return h('form', {
    class: 'card',
    onsubmit: async e => {
      e.preventDefault();
      error.textContent = '';
      send.disabled = true;
      try { await submit(); } catch (err) {
        if (!err.status && err.code !== 'offline') console.error(err);
        if (!signedOut(err)) error.textContent = err.message;
      } finally { send.disabled = false; }
    },
  }, children, error, send);
}

/** Change something on the server, then reload the lists and redraw. */
async function change(method, path, body, done) {
  try {
    await api(method, path, body);
    await store.refresh();
    if (done) toast(done);
    render();
  } catch (e) {
    if (!signedOut(e)) toast(e.message);
  }
}

function dialog(...children) {
  const d = h('dialog', { onclose: () => d.remove() }, children);
  document.body.append(d);
  d.showModal();
  return d;
}

function confirmBox(message, label) {
  return new Promise(resolve => {
    const d = dialog(h('p', {}, message), h('div', { class: 'row' },
      button('Cancel', () => d.close()), button(label, () => { resolve(true); d.close(); }, 'danger')));
    d.addEventListener('close', () => resolve(false));
  });
}

/** Handles "sign in again" answers. True if it moved to another screen. */
let gate = null; // 'sign_in' | 'needs_setup' | 'change_pin'
function signedOut(e) {
  if (e.status !== 401 && e.code !== 'change_pin') return false;
  if (!['sign_in', 'needs_setup', 'change_pin'].includes(e.code)) return false;
  gate = e.code;
  if (gate === 'sign_in') store.forget(); // e.g. a removed teacher: do not leave student lists behind
  render();
  return true;
}

async function sync({ redraw = true } = {}) {
  let changed = false;
  try {
    if (store.data && store.queue.some(i => !i.problem)) { await store.flush(); changed = true; }
    await store.refresh();
    changed = true;
    gate = null;
  } catch (e) {
    if (signedOut(e)) return;
    if (!store.data) { app.replaceChildren(offlineFirstTime(e)); return; }
  }
  // Never redraw under a teacher who is typing or marking.
  if (changed && redraw && ['', '#/', '#/registers'].includes(location.hash)) render();
}

// ---------------------------------------------------------------- sign in

const offlineFirstTime = e => h('main', { class: 'narrow' }, h('h1', {}, 'Attendance'),
  h('div', { class: 'card' }, h('p', {}, e.message), button('Try again', () => sync(), 'primary')));

const pinInput = (autocomplete = 'current-password') => h('input', { type: 'password', inputMode: 'numeric', maxLength: 6, required: true, autocomplete });

async function signedIn() {
  gate = null;
  try { await store.refresh(); } catch (e) { if (!signedOut(e)) throw e; return; }
  go('#/');
  if (store.queue.length) sync();
}

function signInScreen() {
  const name = h('input', { required: true, autocomplete: 'username', value: localStorage.getItem('att.name') || '' });
  const pin = pinInput();
  return h('main', { class: 'narrow' }, h('h1', {}, 'Attendance'),
    form('Sign in', async () => {
      await api('POST', 'login', { name: name.value, pin: pin.value });
      localStorage.setItem('att.name', name.value.trim());
      await signedIn();
    }, field('Your name', name), field('6-digit PIN', pin)),
    h('p', { class: 'muted' }, 'Your admin gives you your first PIN. ', h('a', { href: '#/setup' }, 'I am the admin and forgot mine')));
}

function setupScreen(first) {
  const code = h('input', { type: 'password', required: true, autocomplete: 'off' });
  const name = h('input', { required: true, autocomplete: 'username' });
  const department = h('input', { required: true });
  const pin = pinInput('new-password');
  return h('main', { class: 'narrow' }, h('h1', {}, first ? 'Set up attendance' : 'Reset an admin PIN'),
    form(first ? 'Create the admin' : 'Reset PIN', async () => {
      await api('POST', 'setup', { code: code.value, name: name.value, department: department.value, pin: pin.value });
      localStorage.setItem('att.name', name.value.trim());
      location.hash = '#/';
      await signedIn();
    },
    field('Setup code', code, 'The SETUP_CODE you saved in Cloudflare.'),
    field('Your name', name),
    first && field('Your department', department),
    field('Choose a 6-digit PIN', pin)),
    !first && h('p', {}, h('a', { href: '#/' }, 'Back to sign in')));
}

/** Sign out on the server and show the sign-in screen. */
async function leave() {
  try { await api('POST', 'logout'); } catch { toast('You need the internet to sign out.'); return; }
  store.forget();
  Object.keys(view).forEach(k => { view[k] = null; });
  gate = 'sign_in';
  go('#/');
}

function changePinScreen(forced) {
  const current = pinInput();
  const next = pinInput('new-password');
  const again = pinInput('new-password');
  const body = form('Save PIN', async () => {
    if (next.value !== again.value) throw new Error('The two new PINs are different.');
    await api('POST', 'pin', { current: current.value, next: next.value });
    toast('Your PIN is changed.');
    await signedIn();
  }, field(forced ? 'The PIN your admin gave you' : 'Your present PIN', current), field('New 6-digit PIN', next), field('New PIN again', again));
  return forced
    ? h('main', { class: 'narrow' }, h('h1', {}, 'Choose your own PIN'), h('p', {}, 'Your registers carry your name, so only you should know your PIN.'), body,
      button('Not now, back to sign in', leave), h('p', { class: 'muted' }, 'The PIN your admin gave you will still work next time.'))
    : page('Change my PIN', '#/more', body);
}

// ------------------------------------------------------------- page frame

const TABS = [['#/', 'Home'], ['#/registers', 'Registers'], ['#/reports', 'Reports'], ['#/roster', 'Roster'], ['#/more', 'More']];

function page(title, back, ...children) {
  const here = `#/${(location.hash.split('/')[1] || '')}`;
  return h('div', { class: 'shell' },
    h('header', {}, back && h('a', { class: 'back', href: back, 'aria-label': 'Back' }, '‹'), h('h1', {}, title)),
    h('main', {}, children),
    h('nav', { 'aria-label': 'Main' }, TABS.map(([hash, label]) => h('a', { href: hash, 'aria-current': hash === here ? 'page' : null }, label))));
}

// ------------------------------------------------------------------- home

function registerCard(r) {
  return h('a', { class: `card item ${r.problem ? 'problem' : ''}`, href: `#/register/${r.id}` },
    h('div', {}, h('strong', {}, `${classTitle(r)} · ${nameOf(data().batches, r.batch_id)}`),
      h('span', {}, `${showDate(r.date)}, ${r.time}${r.topic ? ` · ${r.topic}` : ''}`),
      h('span', { class: 'muted' }, r.problem ? r.problem.message : r.waiting ? 'Waiting for internet' : takenBy(r))),
    h('div', { class: 'tally' }, h('b', {}, `${r.roster.length - r.absent.length}/${r.roster.length}`), h('span', {}, 'present')));
}

function homeScreen() {
  const d = data();
  const today = localDate();
  const draft = store.draft;
  const posted = postedOn(d, store.me.department_id, today);
  const todays = store.registers().filter(r => r.date === today);
  const problems = store.registers().filter(r => r.problem && r.date !== today);
  const batches = active(d.batches);
  const start = batches.length
    ? h('div', { class: 'row big' }, !store.me.deo && link('Theory class', '#/new/theory', 'primary'), link('Clinical class', '#/new/clinical', 'primary'))
    : h('div', { class: 'card' }, h('p', {}, 'There are no batches yet.'),
      store.me.admin ? link('Add the first batch', '#/batches', 'primary') : h('p', {}, 'Ask your admin to add them.'));
  return page(showDate(today), null,
    h('p', { class: 'muted' }, `${store.me.name}, ${nameOf(d.departments, store.me.department_id)}${store.me.deo ? ', data entry' : ''}`),
    draft && h('div', { class: 'card notice' }, h('p', {}, `Unfinished: ${classTitle(draft)}, ${nameOf(d.batches, draft.batch_id)}, ${showDate(draft.date)}`),
      h('div', { class: 'row' }, button('Discard', async () => { if (await confirmBox('Discard the unfinished register?', 'Discard')) { store.draft = null; render(); } }), link('Continue', '#/mark', 'primary'))),
    start,
    posted.length > 0 && [h('h2', {}, 'Clinical batches with you today'), posted.map(({ batch, roster, group }) => h('a', { class: 'card item', href: `#/new/clinical/${batch.id}/${group.id}` },
      h('div', {}, h('strong', {}, `${group.name} · ${batch.name}`), h('span', {}, `${roster.time}, ${rosterFor(d, batch.id, group).length} students`)),
      h('span', { class: 'chevron', 'aria-hidden': 'true' }, '›')))],
    problems.length > 0 && [h('h2', {}, 'Needs your attention'), problems.map(registerCard)],
    h('h2', {}, 'Taken today'),
    todays.length ? todays.map(registerCard) : h('p', { class: 'muted' }, 'No classes marked yet.'));
}

// ------------------------------------------------------------- add a class

function newClassScreen(kind, batchId, groupId) {
  const d = data();
  const departments = active(d.departments);
  const posted = postedOn(d, store.me.department_id, localDate());
  const s = {
    department: store.me.department_id,
    batch: batchId ?? (kind === 'clinical' ? posted[0]?.batch.id : null) ?? localStorage.getItem('att.batch') ?? '',
    group: groupId ?? null, // null = follow the roster; '' = whole batch
    subject: '', // '' = the department's own subject
    syllabus: [],
  };
  let timeTouched = false;
  const date = h('input', { type: 'date', required: true, value: localDate(), max: localDate(), onchange: () => draw() });
  const time = h('input', { type: 'time', required: true, value: classTime(), onchange: () => { timeTouched = true; } });
  const topic = h('input', { maxLength: 200, placeholder: 'Optional' });
  const batches = active(d.batches);
  if (!batches.length) return page('Add class', '#/', h('p', {}, 'There are no batches yet.'));
  const colleagues = d.teachers.filter(t => t.active && !t.deo && t.department_id === store.me.department_id);
  const teacher = select([['', 'Choose'], ...colleagues.map(t => [t.id, t.name])], '');
  teacher.required = true;
  const slot = h('div');
  const syllabus = h('div');
  let list = [];
  const owner = () => ownerOf({ subject_id: s.subject, department_id: s.department });
  const drawSyllabus = () => syllabus.replaceChildren(syllabusField(owner(), kind, () => s.syllabus, v => { s.syllabus = v; }));

  function draw() {
    if (!byId(batches, s.batch)) s.batch = batches[0].id;
    const roster = date.value ? rosterOn(d, s.batch, date.value) : null;
    const groups = roster?.groups ?? [];
    const here = g => g.days[weekday(date.value)] === s.department;
    s.groupNow = kind === 'theory' ? null : byId(groups, s.group === null ? groups.find(here)?.id : s.group) ?? null;
    if (kind === 'clinical' && s.groupNow && !timeTouched) time.value = roster.time;
    list = rosterFor(d, s.batch, s.groupNow);
    const again = () => { s.syllabus = []; draw(); drawSyllabus(); };
    slot.replaceChildren(
      store.me.admin && departments.length > 1 ? field('Department', select(departments.map(x => [x.id, x.name]), s.department, v => { s.department = v; s.group = null; again(); })) : '',
      kind === 'theory' && active(d.subjects).length ? field('Subject', select([['', nameOf(d.departments, s.department)], ...active(d.subjects).map(x => [x.id, x.name])], s.subject, v => { s.subject = v; again(); })) : '',
      field('Batch', select(batches.map(b => [b.id, b.name]), s.batch, v => { s.batch = v; s.group = null; draw(); })),
      kind === 'clinical' ? field('Clinical batch', select([...groups.map(g => [g.id, here(g) ? `${g.name} (on the roster)` : g.name]), ['', 'Whole batch']], s.groupNow?.id ?? '', v => { s.group = v; draw(); }),
        !roster ? 'This batch has no roster for that date. Your admin adds it under Roster.' : groups.some(here) ? null : `The roster has no clinical batch in ${nameOf(d.departments, s.department)} that day. Choose one.`) : '',
      h('p', { class: 'muted' }, `${list.length} students`));
  }
  draw();
  drawSyllabus();
  return page(kind === 'theory' ? 'Theory class' : 'Clinical class', '#/',
    form('Mark attendance', async () => {
      if (!list.length) throw new Error('This list has no students yet.');
      if (store.draft && !(await confirmBox('You have an unfinished register. Discard it and start this one?', 'Discard it'))) return;
      localStorage.setItem('att.batch', s.batch);
      const t = store.me.deo ? byId(colleagues, teacher.value) : store.me;
      store.draft = {
        id: newId(), version: 0, department_id: s.department, batch_id: s.batch, kind,
        group_id: s.groupNow?.id ?? null, group_name: s.groupNow?.name ?? '',
        subject_id: s.subject || null, subject_name: nameOf(d.subjects, s.subject), syllabus: s.syllabus,
        teacher_id: t.id, teacher_name: t.name, entered_name: store.me.deo ? store.me.name : null,
        date: date.value, time: time.value, topic: topic.value.trim(), roster: list.map(x => x.id), absent: [], remarks: {},
      };
      go('#/mark');
    }, store.me.deo && field('Teacher who took the class', teacher), slot, h('div', { class: 'row' }, field('Date', date), field('Time', time)), field('Topic', topic), syllabus));
}

/** Type, topic, then the numbered sessions. Ticking one ticks the points it covers; any point can be unticked. */
function pickSessions(topics, classKind, ids, onchange) {
  const chosen = new Set(ids);
  const sessions = topics.filter(t => t.kind);
  const points = topics.filter(t => !t.kind);
  const f = { kind: sessions.find(s => chosen.has(s.id))?.kind ?? (classKind === 'clinical' ? 'NLHP' : 'LH'), topic: '' };
  const pointsOf = s => points.filter(p => s.points.includes(p.code.toUpperCase()));
  const search = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search sessions', oninput: () => draw() });
  const list = h('div', { class: 'topics sessions' });
  const summary = h('p', { class: 'muted' });
  const tick = (t, label = t.title) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: chosen.has(t.id), onchange: e => {
    if (e.target.checked) { chosen.add(t.id); if (t.kind) pointsOf(t).forEach(p => chosen.add(p.id)); } else {
      chosen.delete(t.id);
      const kept = new Set(sessions.filter(s => chosen.has(s.id)).flatMap(pointsOf));
      if (t.kind) pointsOf(t).forEach(p => { if (!kept.has(p)) chosen.delete(p.id); });
    }
    const at = list.scrollTop;
    draw();
    list.scrollTop = at;
  } }), label);
  const grouped = rows => rows.flatMap((t, i) => [t.section !== rows[i - 1]?.section && h('h3', {}, t.section), tick(t)]).filter(Boolean);
  function draw() {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = t => words.every(w => `${t.section} ${t.title}`.toLowerCase().includes(w));
    const found = sessions.filter(s => (!f.kind || s.kind === f.kind) && (!f.topic || s.section === f.topic) && hit(s));
    const open = new Set([f.topic, ...topics.filter(t => chosen.has(t.id)).map(t => t.section)]);
    const near = points.filter(p => open.has(p.section));
    list.replaceChildren(...(near.length ? [h('h2', {}, 'Session')] : []), ...(found.length ? grouped(found) : [h('p', { class: 'muted' }, 'No session matches. Try another type or topic.')]),
      ...(near.length ? [h('h2', {}, 'Points covered'), h('p', { class: 'muted' }, 'Untick any point you did not finish.'), ...grouped(near)] : []));
    const picked = sessions.filter(s => chosen.has(s.id)).map(s => s.code);
    summary.textContent = picked.length ? `Chosen: ${picked.join(', ')}` : 'No session chosen.';
  }
  const sections = [...new Set(topics.map(t => t.section))];
  const d = dialog(h('h2', {}, 'Syllabus session'),
    h('div', { class: 'type-topic' }, field('Type', select([...Object.keys(SESSIONS).map(k => [k, k]), ['', 'All']], f.kind, v => { f.kind = v; draw(); })),
    field('Topic', select([['', 'All topics'], ...sections.map(s => [s, s])], f.topic, v => { f.topic = v; draw(); list.scrollTop = 0; }))),
    search, list, summary, h('div', { class: 'row' }, button('Cancel', () => d.close()),
      button('Done', () => { onchange([...chosen].sort((a, b) => a - b)); d.close(); }, 'primary')));
  draw();
}

/** "Syllabus topics (optional)": what is chosen, and a searchable list to change it. Nothing if the subject has no list. */
function syllabusField(owner, kind, value, onchange) {
  const topics = data().syllabus.filter(t => t.owner === owner && (t.active || value().includes(t.id)));
  if (!topics.length) return '';
  const box = h('div', { class: 'field' });
  const paint = () => box.replaceChildren(h('span', {}, 'Syllabus topics'),
    ...topics.filter(t => value().includes(t.id)).sort((a, b) => Boolean(b.kind) - Boolean(a.kind)).map(t => h('div', { class: t.kind ? 'picked session' : 'picked' }, t.title)),
    button(value().length ? 'Change' : 'Choose from syllabus (optional)', () => (topics.some(t => t.kind) ? pickSessions(topics, kind, value(), ids => { onchange(ids); paint(); }) : open())));
  function open() {
    const chosen = new Set(value());
    const search = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search topics', oninput: () => draw() });
    const list = h('div', { class: 'topics' });
    const unit = section => { // ticks or clears every point of a topic
      const ids = topics.filter(t => t.section === section).map(t => t.id);
      const full = ids.every(x => chosen.has(x));
      return h('label', { class: 'check unit' }, h('input', { type: 'checkbox', checked: full, onchange: () => {
        ids.forEach(x => (full ? chosen.delete(x) : chosen.add(x)));
        const at = list.scrollTop;
        draw();
        list.scrollTop = at;
      } }), section);
    };
    const draw = () => {
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      const found = topics.filter(t => words.every(w => `${t.section} ${t.title}`.toLowerCase().includes(w)));
      list.replaceChildren(...(found.length ? found.flatMap((t, i) => [
        t.section && t.section !== found[i - 1]?.section ? unit(t.section) : '',
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: chosen.has(t.id), onchange: e => { if (e.target.checked) chosen.add(t.id); else chosen.delete(t.id); const at = list.scrollTop; draw(); list.scrollTop = at; } }), t.title),
      ]).filter(Boolean) : [h('p', { class: 'muted' }, 'No topic matches.')]));
    };
    draw();
    const d = dialog(h('h2', {}, 'Syllabus topics'), search, list, h('div', { class: 'row' }, button('Cancel', () => d.close()),
      button('Done', () => { onchange([...chosen].sort((a, b) => a - b)); paint(); d.close(); }, 'primary')));
  }
  paint();
  return box;
}

// ------------------------------------------------------------ mark numbers

/** The number buttons, regular students first, odd batch in its own block. */
function numberGrid(students, isOn, toggle, words) {
  const make = list => h('div', { class: 'grid' }, list.map(s => {
    const b = h('button', { type: 'button', class: 'num', onclick: () => { toggle(s.id); paint(); } },
      h('b', {}, s.roll), s.name && h('span', {}, s.name));
    const paint = () => {
      const on = isOn(s.id);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      b.setAttribute('aria-label', `${s.roll} ${s.name} ${on ? words[0] : words[1]}`);
    };
    paint();
    return b;
  }));
  const odd = students.filter(s => s.odd);
  return [make(students.filter(s => !s.odd)), odd.length > 0 && [h('h2', {}, 'Odd batch'), make(odd)]];
}

const studentsOf = register => sortStudents(register.roster.map(id => byId(data().students, id)).filter(Boolean));

const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

function markScreen() {
  const draft = store.draft;
  if (!draft) return homeScreen();
  const students = studentsOf(draft);
  const absent = new Set(draft.absent);
  const count = h('div', { class: 'count', 'aria-live': 'polite' });
  const paint = () => count.replaceChildren(h('span', {}, 'Present ', h('b', {}, draft.roster.length - absent.size)), h('span', { class: 'bad' }, 'Absent ', h('b', {}, absent.size)));
  const toggle = id => {
    if (!absent.delete(id)) absent.add(id);
    draft.absent = [...absent];
    store.draft = draft;
    paint();
  };
  paint();

  function check() {
    const away = students.filter(s => absent.has(s.id));
    const date = h('input', { type: 'date', value: draft.date, max: localDate(), required: true });
    const time = h('input', { type: 'time', value: draft.time, required: true });
    const topic = h('input', { maxLength: 200, value: draft.topic, placeholder: 'Optional' });
    let topics = draft.syllabus ?? [];
    const syllabus = syllabusField(ownerOf(draft), draft.kind, () => topics, v => { topics = v; });
    const remarks = away.map(s => [s, h('input', { maxLength: 100, value: draft.remarks[s.id] || '', placeholder: 'Remark (optional)', 'aria-label': `Remark for ${s.roll}` })]);
    const keep = () => {
      Object.assign(draft, { date: date.value, time: time.value, topic: topic.value.trim(), syllabus: topics, remarks: Object.fromEntries(remarks.filter(([, i]) => i.value.trim()).map(([s, i]) => [s.id, i.value.trim()])) });
      store.draft = draft;
    };
    const d = dialog(h('h2', {}, `${draft.roster.length - away.length} present, ${away.length} absent`),
      h('p', { class: 'muted' }, 'Does this match your headcount?'),
      form('Save register', async () => {
        keep();
        const { allow_duplicate, ...register } = draft;
        store.enqueue(allow_duplicate ? draft : register);
        store.draft = null;
        d.close();
        go(`#/register/${draft.id}`);
        sendNow(draft.id);
      },
      h('div', { class: 'row' }, field('Date', date), field('Time', time)), field('Topic', topic), syllabus,
      remarks.length > 0 && h('div', { class: 'absentees' }, remarks.map(([s, input]) => h('div', {}, h('b', {}, s.roll), h('div', {}, s.name && h('span', {}, s.name), input))))),
      button('Back to the numbers', () => { keep(); d.close(); }));
  }

  // The same class, already saved by someone: say so before the marking, not after it.
  const twin = draft.version === 0 && store.registers().find(r => r.id !== draft.id && r.date === draft.date && r.kind === draft.kind
    && r.batch_id === draft.batch_id && ownerOf(r) === ownerOf(draft) && (r.group_id ?? null) === draft.group_id
    && (r.kind === 'clinical' || Math.abs(minutes(r.time) - minutes(draft.time)) < 60));
  return h('div', { class: 'shell marking' },
    h('header', {}, h('a', { class: 'back', href: '#/', 'aria-label': 'Back' }, '‹'),
      h('div', {}, h('h1', {}, `${classTitle(draft)} · ${nameOf(data().batches, draft.batch_id)}`), h('p', {}, `${showDate(draft.date)}, ${draft.time}`))),
    h('main', {},
      twin && h('p', { class: 'card notice' }, `This class was already marked for ${showDate(draft.date)}, at ${twin.time}${twin.teacher_name ? ` by ${twin.teacher_name}` : ''}. `, h('a', { href: `#/register/${twin.id}` }, 'Open it')),
      h('p', { class: 'muted' }, 'Everyone is present. Tap the absentees.'),
      numberGrid(students, id => absent.has(id), toggle, ['absent', 'present'])),
    h('footer', {}, count, button('Check and save', check, 'primary')));
}

async function sendNow(id) {
  try { await store.flush(); } catch (e) {
    if (signedOut(e)) return;
    toast('Saved on this phone. It will upload when the internet is back.');
  }
  if (location.hash === `#/register/${id}`) render();
}

// ------------------------------------------------------------ one register

const fetched = store.older;

function registerScreen(id) {
  const d = data();
  const r = store.registers().find(x => x.id === id) ?? fetched.get(id);
  if (!r) return page('Register', '#/registers', h('p', {}, 'This register is not on this phone. Open it from Registers.'));
  const students = studentsOf(r);
  const absent = students.filter(s => r.absent.includes(s.id));
  const message = shareText(r, { batch: nameOf(d.batches, r.batch_id), department: nameOf(d.departments, r.department_id), students: d.students, syllabus: d.syllabus });
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ text: message }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(message); toast('Copied.'); } catch { toast('This browser does not allow copying.'); }
  };
  const resend = patch => {
    const item = store.queue.find(i => i.register.id === id);
    store.enqueue({ ...item.register, ...patch });
    render();
    sendNow(id);
  };
  const discard = async () => {
    if (!(await confirmBox('Remove your unsent version from this phone? It cannot be brought back.', 'Remove'))) return;
    store.drop(id);
    go('#/');
    sync();
  };
  const problem = r.problem && h('div', { class: 'card notice' }, h('p', {}, h('strong', {}, 'Not uploaded. '), r.problem.message),
    h('div', { class: 'row' }, button('Remove mine', discard),
      r.problem.code === 'duplicate' && button('It is a separate class', () => resend({ allow_duplicate: true }), 'primary'),
      r.problem.code === 'conflict' && button('Use my version', () => resend({ version: r.problem.version }), 'primary'),
      !['duplicate', 'conflict', 'deleted'].includes(r.problem.code) && button('Try again', () => resend({}), 'primary')));
  const history = h('div');
  const showHistory = async () => {
    try {
      const { changes } = await api('GET', `registers/${id}/changes`);
      const states = [...changes.map(c => c.before), r];
      const rollOf = sid => byId(d.students, sid)?.roll ?? '?';
      history.replaceChildren(h('ul', { class: 'history' }, h('li', {}, `Taken by ${takenBy(r)}, ${new Date(r.created_at).toLocaleString()}`),
        changes.map((c, i) => h('li', {}, `${c.teacher}, ${new Date(c.at).toLocaleString()}: ${describeChange(c.before, states[i + 1], rollOf) || 'no change'}`))));
    } catch (e) { if (!signedOut(e)) toast(e.message); }
  };
  const edit = async () => {
    if (store.draft && store.draft.id !== id && !(await confirmBox('You have an unfinished register. Discard it and edit this one?', 'Discard it'))) return;
    const { waiting, problem: _, ...register } = r;
    store.draft = register;
    go('#/mark');
  };
  const remove = async () => {
    if (!(await confirmBox(`Delete this register for all ${r.roster.length} students?`, 'Delete'))) return;
    try {
      await api('DELETE', `registers/${id}`, { version: r.version });
      fetched.delete(id);
      await store.refresh();
      toast('Register deleted.');
      go('#/registers');
    } catch (e) { if (!signedOut(e)) toast(e.message); }
  };
  return page(classTitle(r), '#/registers', problem,
    h('div', { class: 'card' },
      h('p', {}, `${nameOf(d.batches, r.batch_id)}, ${nameOf(d.departments, r.department_id)}`),
      h('p', {}, `${showDate(r.date)}, ${r.time}`), r.topic && h('p', {}, `Topic: ${r.topic}`), coveredLines(d.syllabus, r).map(line => h('p', {}, line)),
      h('p', { class: 'count' }, h('span', {}, 'Present ', h('b', {}, r.roster.length - r.absent.length)), h('span', { class: 'bad' }, 'Absent ', h('b', {}, r.absent.length))),
      absent.length ? h('ul', { class: 'away' }, absent.map(s => h('li', {}, h('b', {}, s.roll), ' ', s.name, r.remarks[s.id] && h('em', {}, ` ${r.remarks[s.id]}`)))) : h('p', {}, 'No one was absent.'),
      h('p', { class: 'muted' }, r.waiting ? (r.problem ? '' : 'Saved on this phone, waiting to upload.') : `Saved. Taken by ${takenBy(r)}.`)),
    h('div', { class: 'row' }, button('Share on WhatsApp', share, 'primary'), button('Copy text', copy)),
    myRegister(r) && h('div', { class: 'row' }, !r.problem && button('Edit', edit), !r.waiting && !store.me.deo && button('Delete', remove, 'danger')),
    !r.waiting && [button('Who changed this?', showHistory), history]);
}

// --------------------------------------------------------- list of registers

const monthEnd = month => { const [y, m] = month.split('-').map(Number); return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`; };
const departmentPicker = (value, onchange) => (store.me.admin && active(data().departments).length > 1 ? field('Department', select(active(data().departments).map(x => [x.id, x.name]), value, onchange)) : '');
const view = { owner: null, department: null, month: null, from: null, to: null, batch: null };

function registersScreen() {
  view.department ??= store.me.department_id;
  view.month ??= localDate().slice(0, 7);
  const list = h('div');
  const draw = async () => {
    const mine = r => r.department_id === view.department && r.date.startsWith(view.month);
    const show = rows => list.replaceChildren(...(rows.length ? rows.map(registerCard) : [h('p', { class: 'muted' }, 'No classes marked this month.')]));
    const local = store.registers().filter(mine);
    show(local);
    const asked = `${view.department}${view.month}`;
    try {
      const { registers } = await api('GET', `registers?department=${view.department}&from=${view.month}-01&to=${monthEnd(view.month)}`);
      if (asked !== `${view.department}${view.month}`) return;
      registers.forEach(r => fetched.set(r.id, r));
      const waiting = local.filter(r => r.waiting);
      show([...waiting, ...registers.filter(r => !waiting.some(w => w.id === r.id))].sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)));
    } catch (e) { if (!signedOut(e)) list.prepend(h('p', { class: 'muted' }, 'Offline: showing only what is on this phone.')); }
  };
  draw();
  return page('Registers', null,
    h('div', { class: 'row' }, departmentPicker(view.department, v => { view.department = v; draw(); }),
      field('Month', h('input', { type: 'month', value: view.month, max: localDate().slice(0, 7), onchange: e => { if (/^\d{4}-\d\d$/.test(e.target.value)) { view.month = e.target.value; draw(); } } }))),
    list);
}

// --------------------------------------------------------- reports, exports

/** What a report or syllabus can be for: your department (an admin: every one), then the shared subjects. */
const owners = () => [
  ...data().departments.filter(x => (store.me.admin ? x.active : x.id === store.me.department_id)).map(x => [`d:${x.id}`, x.name]),
  ...(store.me.deo ? [] : active(data().subjects).map(x => [`s:${x.id}`, x.name])),
];

function sessionReport(progress) {
  const { totals, groups } = hoursSummary(progress);
  const note = s => (s.status === 'Pending' ? '' : ` ${s.done} of ${s.hours} h, ${s.dates.map(showDate).join(', ')}${s.finished.length && s.status === 'Partly' ? `; done by ${s.finished.join(', ')}` : ''}`);
  return [h('h2', {}, 'Syllabus hours in these dates'),
    h('table', { class: 'summary hours' }, h('thead', {}, h('tr', {}, ['Type', 'Done', 'Allotted', '%'].map(x => h('th', {}, x)))),
      h('tbody', {}, [...totals, ...groups].map(r => h('tr', {}, h('th', { scope: 'row' }, r.kind), h('td', {}, r.done), h('td', {}, r.allotted), h('td', {}, r.percent === null ? '–' : `${(r.percent * 100).toFixed(1)}%`))))),
    groups.length > 0 && h('p', { class: 'muted' }, 'NLHP counts only what every clinical batch has completed.'),
    Object.keys(SESSIONS).map(k => {
      const list = progress.filter(s => s.kind === k);
      return list.length > 0 && h('details', {}, h('summary', {}, `${k}: ${list.filter(s => s.status === 'Done').length} of ${list.length} sessions done`),
        list.map(s => h('p', { class: s.status === 'Pending' ? 'muted' : '' }, s.status === 'Done' ? '✓ ' : '', s.title, h('small', {}, note(s)))));
    })];
}

function reportsScreen() {
  const d = data();
  view.owner ??= `d:${store.me.department_id}`;
  const today = localDate();
  view.from ??= `${today.slice(0, 7)}-01`;
  view.to ??= today;
  const batches = [...active(d.batches), ...d.batches.filter(b => !b.active)]; // archived ones can still be exported
  if (!batches.length) return page('Reports', null, h('p', {}, 'There are no batches yet.'));
  if (!byId(batches, view.batch)) view.batch = batches[0].id;
  const out = h('div');
  let turn = 0;

  const draw = async () => {
    const mine = ++turn;
    if (!view.from || !view.to || view.from > view.to) { out.replaceChildren(h('p', { class: 'error' }, 'The first date must be before the last date.')); return; }
    out.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
    let registers;
    try {
      ({ registers } = await api('GET', `registers?${view.owner[0] === 's' ? 'subject' : 'department'}=${view.owner.slice(2)}&batch=${view.batch}&from=${view.from}&to=${view.to}`));
    } catch (e) {
      if (mine === turn && !signedOut(e)) out.replaceChildren(h('p', { class: 'error' }, `${e.message} Reports need the internet, so that every teacher's classes are counted.`));
      return;
    }
    if (mine !== turn) return;
    registers = registers.filter(r => ownerOf(r) === view.owner); // a department's list also has its shared-subject classes
    const ctx = {
      syllabus: d.syllabus.filter(t => t.owner === view.owner),
      groups: (rosterOn(d, view.batch, view.to)?.groups ?? []).map(g => g.name),
      department: owners().find(([v]) => v === view.owner)?.[1] ?? '', batch: nameOf(d.batches, view.batch), from: view.from, to: view.to,
      low: d.low_percent, students: d.students.filter(s => s.batch_id === view.batch), registers,
    };
    const rows = summarise(ctx.students, registers);
    const held = kind => registers.filter(r => r.kind === kind).length;
    const cell = t => h('td', { class: isLow(t, d.low_percent) ? 'low' : '' }, t.held ? [h('b', {}, `${t.percent}%`), h('span', {}, `${t.present}/${t.held}`)] : '–');
    const waiting = store.queue.length;
    const progress = sessionProgress(ctx.syllabus, registers, ctx.groups);
    const topics = coverage(ctx.syllabus.filter(t => !t.kind), registers);
    const done = topics.filter(t => t.dates.length).length;
    out.replaceChildren(
      waiting ? h('p', { class: 'card notice' }, `${waiting} register${waiting > 1 ? 's' : ''} on this phone ${waiting > 1 ? 'are' : 'is'} not uploaded yet, so not counted here.`) : '',
      h('p', {}, `${held('theory')} theory and ${held('clinical')} clinical classes. Below ${d.low_percent}% is highlighted.`),
      registers.length ? h('div', { class: 'row' },
        button('Download Excel', () => download(excelRegister(ctx), `attendance ${ctx.batch} ${ctx.department} ${ctx.from} to ${ctx.to}.xlsx`), 'primary'),
        button('PDF or print', () => print(ctx))) : '',
      progress.length ? h('section', {}, sessionReport(progress)) : '',
      topics.length ? h('details', {}, h('summary', {}, `Syllabus ${progress.length ? 'points' : 'topics'}: ${done} of ${topics.length} covered in these dates`),
        topics.map(t => h('p', { class: t.dates.length ? '' : 'muted' }, t.dates.length ? '✓ ' : '', t.title, h('small', {}, t.dates.length ? ` ${t.dates.map(showDate).join(', ')}` : ' not yet')))) : '',
      registers.length ? h('table', { class: 'summary' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Student'), h('th', {}, 'Theory'), h('th', {}, 'Clinical'))),
        h('tbody', {}, rows.map(row => h('tr', {}, h('th', { scope: 'row' }, h('b', {}, row.student.roll), row.student.name && h('span', {}, row.student.name)), cell(row.theory), cell(row.clinical))))) : '');
  };
  draw();
  const dateInput = key => h('input', { type: 'date', value: view[key], onchange: e => { view[key] = e.target.value; draw(); } });
  return page('Reports', null, h('div', { class: 'card' },
    owners().length > 1 && field('Subject', select(owners(), view.owner, v => { view.owner = v; draw(); })),
    field('Batch', select(batches.map(b => [b.id, b.active ? b.name : `${b.name} (archive)`]), view.batch, v => { view.batch = v; draw(); })),
    h('div', { class: 'row' }, field('From', dateInput('from')), field('To', dateInput('to')))), out);
}

function download(bytes, name) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = h('a', { href: url, download: name.replace(/[\\/:*?"<>|]/g, '-') });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function print(ctx) {
  document.getElementById('print').replaceChildren(...printPages(ctx, h));
  const title = document.title;
  document.title = `attendance ${ctx.batch} ${ctx.department} ${ctx.from} to ${ctx.to}`; // the PDF's file name
  window.addEventListener('afterprint', () => { document.title = title; }, { once: true });
  window.print();
}

// ----------------------------------------------------------------- roster

const membersOf = (batchId, g) => data().students.filter(s => s.batch_id === batchId && s.active && g.members.includes(s.id));

function rosterTable(roster, mine, today) {
  const d = data();
  return h('div', { class: 'scroll' }, h('table', { class: 'roster' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Day'), roster.groups.map(g => h('th', {}, g.name, h('span', {}, rangesOf(membersOf(roster.batch_id, g))))))),
    h('tbody', {}, DAYS.map((name, i) => h('tr', { class: today === i + 1 ? 'today' : '' }, h('th', { scope: 'row' }, name.slice(0, 3)),
      roster.groups.map(g => h('td', { class: g.days[i + 1] === mine ? 'mine' : '' }, nameOf(d.departments, g.days[i + 1]) || '–')))))));
}

function rosterScreen() {
  const d = data();
  const today = localDate();
  const batches = active(d.batches);
  return page('Roster', null,
    !batches.length && h('p', {}, 'There are no batches yet.'),
    store.me.admin && batches.length > 0 && link('Upload from Excel', '#/upload-roster'),
    batches.map(b => {
      const all = d.rosters.filter(r => r.batch_id === b.id).sort((x, y) => y.from_date.localeCompare(x.from_date));
      const current = rosterOn(d, b.id, today);
      const tools = r => store.me.admin && h('div', { class: 'row' }, link('Edit', `#/edit-roster/${b.id}/${r.id}`), link('Copy to a new roster', `#/edit-roster/${b.id}/${r.id}/copy`),
        button('Delete', async () => { if (await confirmBox(`Delete the ${b.name} roster that starts on ${showDate(r.from_date)}? Registers already taken are kept.`, 'Delete')) change('DELETE', `rosters/${r.id}`, {}, 'Roster deleted.'); }, 'danger'));
      const show = r => [h('p', {}, `${r.from_date > today ? 'Starts' : 'From'} ${showDate(r.from_date)}, at ${r.time}`), rosterTable(r, store.me.department_id, r === current ? weekday(today) : null), tools(r)];
      const old = all.filter(r => r.from_date < (current?.from_date ?? ''));
      return [h('h2', {}, b.name),
        all.filter(r => r.from_date > today).map(show), current && show(current),
        !all.length && h('p', { class: 'muted' }, store.me.admin ? 'No roster yet.' : 'No roster yet. Your admin adds it.'),
        !all.length && store.me.admin && link('Add a roster', `#/edit-roster/${b.id}`, 'primary'),
        old.length > 0 && h('details', {}, h('summary', {}, `Earlier rosters (${old.length})`), old.map(show))];
    }));
}

function uploadRosterScreen() {
  const d = data();
  const out = h('div');
  const file = h('input', { type: 'file', required: true, accept: '.xlsx', onchange: () => out.replaceChildren() });
  const blank = () => download(workbook([
    { name: 'Roster', text: true, widths: [12, 14, 10, 15, 22, ...DAYS.map(() => 18)], freeze: { columns: 0, rows: 1 }, rows: [ROSTER_COLUMNS.map(v => ({ v, s: 'head' }))] },
    { name: 'Instructions', text: true, widths: [110], rows: rosterInstructions(d).map((v, i) => [{ v, s: i ? 'text' : 'title' }]) },
  ]), 'roster blank.xlsx');

  const check = (sheets, chosen = {}) => show(rosterFromSheets(sheets, data(), chosen), sheets, chosen);
  const show = ({ rosters, errors, unknown, unmatched }, sheets, chosen) => {
    if (unmatched.length) { // ask which batch is meant before anything else
      const picks = unmatched.map(name => [name, select([['', 'Choose'], ...active(data().batches).map(b => [b.id, b.name])], '')]);
      picks.forEach(([, pick]) => { pick.required = true; });
      out.replaceChildren(h('div', {}, h('h2', {}, 'Which batch is it?'), h('p', {}, 'The batch has another name in the app. Nothing is saved yet.'),
        form('Continue', async () => check(sheets, { ...chosen, ...Object.fromEntries(picks.map(([name, pick]) => [name, pick.value])) }), picks.map(([name, pick]) => field(`"${name}" in the file is`, pick)))));
      out.scrollIntoView({ block: 'start' });
      return;
    }
    if (!rosters.length) {
      out.replaceChildren(h('div', { class: 'card notice' }, h('h2', {}, 'Nothing is saved yet'),
        unknown.length ? h('p', {}, `These departments are not in the app: ${unknown.join(', ')}. Add them, or correct the name in the file, and upload it again. `, h('a', { href: '#/departments' }, 'Open departments')) : '',
        errors.slice(0, 12).map(e => h('p', {}, e)), errors.length > 12 && h('p', {}, `And ${errors.length - 12} more.`)));
      return;
    }
    const risky = rosters.some(r => r.replaces || r.doubts.length);
    const save = button(rosters.length > 1 ? `Save ${rosters.length} rosters` : 'Save roster', async () => {
      if (risky && !(await confirmBox('Please read the notes above the tables. Save anyway?', 'Save anyway'))) return;
      save.disabled = true;
      try {
        for (const r of rosters) await api('PUT', `rosters/${r.id}`, { batch_id: r.batch.id, from_date: r.from_date, time: r.time, groups: r.groups });
        await store.refresh();
        toast('Roster saved.');
        go('#/roster');
      } catch (e) {
        save.disabled = false;
        if (!signedOut(e)) toast(e.message);
      }
    }, 'primary');
    out.replaceChildren(h('h2', {}, 'Compare with the printed roster'), h('p', {}, 'Nothing is saved until you press Save. The app cannot tell if two departments were swapped. Swipe a table sideways to see every clinical batch.'),
      ...rosters.flatMap(r => [h('h2', {}, r.batch.name), h('p', {}, `From ${showDate(r.from_date)}, at ${r.time}`),
        ...(r.replaces ? [h('p', { class: 'card notice' }, 'This replaces the roster that already starts on that date. Registers already taken are kept.')] : []),
        ...r.doubts.map(x => h('p', { class: 'card notice' }, x)),
        rosterTable({ batch_id: r.batch.id, groups: r.groups }, store.me.department_id, null)]), save);
    out.scrollIntoView({ block: 'start' });
  };

  return page('Upload roster', '#/roster',
    h('p', {}, '1. Download the blank Excel. Its second sheet tells an AI, or a colleague, how to fill it.'), button('Download blank Excel', blank),
    h('p', {}, '2. Give it the file and the clinical posting page. Leave out pages with names of teachers.'),
    h('p', {}, '3. Upload the filled file here and check it.'),
    form('Check the file', async () => {
      if (file.files[0].size > 5_000_000) throw new Error('That file is too big.');
      check(await readSheets(file.files[0]));
    }, field('Filled Excel file', file)), out);
}

function editRosterScreen(batchId, rosterId, copy) {
  const d = data();
  const batch = byId(d.batches, batchId);
  const source = rosterId && byId(d.rosters, rosterId);
  if (!batch || (rosterId && !source)) return page('Roster', '#/roster', h('p', {}, 'That roster no longer exists.'));
  const students = rosterFor(d, batchId);
  const departments = active(d.departments);
  let groups = source ? source.groups.map(g => ({ ...g, text: rangesOf(membersOf(batchId, g)) })) : ['A', 'B', 'C', 'D', 'E', 'F'].map(name => ({ id: newId(), name, text: '', days: {} }));
  const from = h('input', { type: 'date', required: true, value: source && !copy ? source.from_date : localDate() });
  const time = h('input', { type: 'time', required: true, value: source?.time ?? '09:00' });
  const groupBox = h('div');
  const dayBox = h('div');

  const drawGroups = () => groupBox.replaceChildren(...groups.map(g => h('div', { class: 'group-row' },
    h('input', { required: true, maxLength: 40, value: g.name, 'aria-label': 'Name of the clinical batch', oninput: e => { g.name = e.target.value; }, onchange: () => drawDays() }),
    h('input', { required: true, value: g.text, placeholder: '1-16', 'aria-label': `Numbers in ${g.name}`, oninput: e => { g.text = e.target.value; } }),
    groups.length > 1 && button('✕', () => { groups = groups.filter(x => x !== g); drawGroups(); drawDays(); }))),
  button('Add a clinical batch', () => { groups.push({ id: newId(), name: String.fromCharCode(65 + groups.length), text: '', days: {} }); drawGroups(); drawDays(); }));

  const drawDays = () => dayBox.replaceChildren(...DAYS.flatMap((name, i) => [
    h('fieldset', {}, h('legend', {}, name), groups.map(g => h('label', { class: 'day-row' }, h('span', {}, g.name),
      select([['', '–'], ...departments.map(x => [x.id, x.name])], g.days[i + 1] ?? '', v => { if (v) g.days[i + 1] = v; else delete g.days[i + 1]; })))),
    i === 0 ? h('div', {}, button('Fill Tuesday to Saturday by rotation', () => {
      if (groups.some(g => !g.days[1])) { toast('Choose a department for every clinical batch on Monday first.'); return; }
      groups = rotateFromMonday(groups);
      drawDays();
      toast('Filled. Check it against the printed roster.');
    }), h('p', { class: 'muted' }, 'For rosters where each batch moves one department on every day: A takes on Tuesday what B had on Monday.')) : '',
  ]).filter(Boolean));
  drawGroups();
  drawDays();

  return page(source ? (copy ? 'New roster' : 'Edit roster') : 'New roster', '#/roster', form('Save roster', async () => {
    const byRoll = new Map(students.map(s => [s.roll, s.id]));
    const taken = new Map();
    const rows = groups.map(g => {
      const { students: wanted, errors } = parseStudents(g.text.replace(/,/g, '\n'), 0);
      if (errors.length) throw new Error(`${g.name}: ${errors[0]}`);
      const missing = wanted.filter(w => !byRoll.has(w.roll)).map(w => w.roll);
      if (missing.length) throw new Error(`${g.name}: ${missing.slice(0, 5).join(', ')} ${missing.length > 1 ? 'are' : 'is'} not in ${batch.name}. Add ${missing.length > 1 ? 'them' : 'it'} under Batches and students first.`);
      const twice = wanted.find(w => taken.has(w.roll));
      if (twice) throw new Error(`${twice.roll} is in both ${taken.get(twice.roll)} and ${g.name}.`);
      wanted.forEach(w => taken.set(w.roll, g.name));
      return { id: g.id, name: g.name, members: wanted.map(w => byRoll.get(w.roll)), days: g.days };
    });
    const doubts = rosterDoubts(rows, students, d.departments);
    if (doubts.length && !(await confirmBox(`${doubts.join(' ')} Save anyway?`, 'Save anyway'))) return;
    await api('PUT', `rosters/${source && !copy ? source.id : newId()}`, { batch_id: batchId, from_date: from.value, time: time.value, groups: rows });
    await store.refresh();
    toast('Roster saved.');
    go('#/roster');
  },
  h('p', {}, h('strong', {}, batch.name)),
  h('div', { class: 'row' }, field('Starts on', from), field('Time', time)),
  h('h2', {}, 'Clinical batches'), h('p', { class: 'muted' }, 'Name and roll numbers, for example 71-77, O1-O9.'), groupBox,
  h('h2', {}, 'Who goes where'), departments.length < groups.length && h('p', {}, 'Some departments may be missing. ', h('a', { href: '#/departments' }, 'Add departments')), dayBox));
}

// --------------------------------------------------------------- syllabus

function syllabusScreen() {
  const d = data();
  view.owner ??= `d:${store.me.department_id}`;
  const topics = d.syllabus.filter(t => t.owner === view.owner && t.active);
  const sessions = topics.filter(t => t.kind).length;
  const text = h('textarea', { rows: 6, required: true, placeholder: 'Unit\tTopic' });
  const file = h('input', { type: 'file', required: true, accept: '.xlsx' });
  const save = async rows => {
    if (!rows.length) throw new Error('No topics were found.');
    const subject = owners().find(([v]) => v === view.owner)[1];
    const sessions = rows.filter(r => r.kind);
    const what = sessions.length
      ? `${sessions.length} sessions (${Object.keys(SESSIONS).map(k => `${k} ${sessions.filter(s => s.kind === k).reduce((n, s) => n + s.hours, 0)} hours`).join(', ')}) and ${rows.length - sessions.length} points`
      : `${rows.length} topics`;
    if (!(await confirmBox(`Add ${what} to ${subject}? The first is "${rows[0].title}" and the last is "${rows.at(-1).title}". Those already listed are updated, not repeated.`, 'Add to syllabus'))) return;
    for (const part of chunk(rows, 300)) await api('PUT', 'syllabus/list', { owner: view.owner, topics: part });
    await store.refresh();
    toast('Topics saved.');
    render();
  };
  const remove = async (list, what) => {
    if (await confirmBox(`Remove ${what}? Registers that already name ${list.length > 1 ? 'them' : 'it'} keep ${list.length > 1 ? 'them' : 'it'}.`, 'Remove')) change('DELETE', 'syllabus/list', { ids: list.map(t => t.id) }, 'Removed.');
  };
  return page('Syllabus topics', '#/more', field('Subject', select(owners(), view.owner, v => { view.owner = v; render(); })),
    form('Add from Excel', async () => {
      if (file.files[0].size > 5_000_000) throw new Error('That file is too big.');
      const { topics: rows, errors } = syllabusFromSheets(await readSheets(file.files[0]));
      if (errors.length) throw new Error(`Please correct the file: ${errors.slice(0, 4).join(' ')}${errors.length > 4 ? ` And ${errors.length - 4} more.` : ''}`);
      await save(rows);
    }, field('Excel file', file, 'One sheet with the points (Topic No, Topic, Point No, Point, Paper, Term) and, for hours, one with the sessions (Topic No, Topic, Type, Session No, Session title, Points, Hours, Paper, Term).')),
    h('details', {}, h('summary', {}, 'Type or paste topics instead'),
      form('Add topics', () => save(parseTopics(text.value)), field('Paste topics', text, 'Two columns from Excel (unit, topic), or one topic on each line.'))),
    h('h2', {}, sessions ? `${sessions} sessions, ${topics.length - sessions} points` : `${topics.length} topics`),
    topics.length > 1 && button('Remove all', () => remove(topics, `all ${topics.length} entries`), 'danger'),
    topics.map((t, i) => [t.section && t.section !== topics[i - 1]?.section && h('h3', {}, t.section),
      h('div', { class: 'card item' }, h('div', {}, t.title, t.kind && h('span', {}, `${t.hours} h${t.points.length ? `, points ${t.points.join(', ')}` : ''}`)), button('Remove', () => remove([t], `"${t.title}"`)))]));
}

// ------------------------------------------------------------ more / admin

function moreScreen() {
  const d = data();
  const low = h('input', { type: 'number', min: 0, max: 100, required: true, value: d.low_percent });
  const signOut = async () => {
    const waiting = store.queue.length;
    if (waiting && !(await confirmBox(`${waiting} register${waiting > 1 ? 's have' : ' has'} not been uploaded. They stay on this phone, and upload only when you sign in here again.`, 'Sign out'))) return;
    await leave();
  };
  return page('More', null,
    h('p', { class: 'muted' }, `Signed in as ${store.me.name}, ${nameOf(d.departments, store.me.department_id)}`),
    store.me.admin && [h('h2', {}, 'Admin'), h('div', { class: 'stack' }, link('Batches and students', '#/batches'), link('Teachers and operators', '#/teachers'), link('Departments', '#/departments'), link('Shared subjects', '#/subjects'), link('Syllabus topics', '#/syllabus')),
      form('Save', async () => { await api('PUT', 'settings', { low_percent: Number(low.value) }); await store.refresh(); toast('Saved.'); }, field('Highlight attendance below (%)', low, 'Check the figure your university requires.'))],
    h('h2', {}, 'You'), h('div', { class: 'stack' }, link('Change my PIN', '#/pin'), button('Sign out', signOut)));
}

const needAdmin = screen => (...a) => (store.me.admin ? screen(...a) : homeScreen());

const archive = rows => rows.length > 0 && h('details', {}, h('summary', {}, `Archive (${rows.length})`), rows);
const people = n => `${n} student${n === 1 ? '' : 's'}`;

/** Departments and batches are both a list of names that can be archived and restored. */
function namesScreen(title, back, resource, rows, placeholder, extra, remove) {
  const name = h('input', { required: true, maxLength: 80, placeholder });
  const card = row => h('div', { class: `card item ${row.active ? '' : 'past'}` }, h('div', {}, h('strong', {}, row.name), extra?.(row)),
      h('div', { class: 'row' },
        button('Rename', () => {
          const input = h('input', { required: true, maxLength: 80, value: row.name });
          const dlg = dialog(form('Save', async () => { await api('PUT', `${resource}/${row.id}`, { name: input.value, active: row.active }); await store.refresh(); dlg.close(); render(); }, field('Name', input)), button('Cancel', () => dlg.close()));
        }),
        remove && button('Delete', () => remove(row), 'danger'),
        !(row.active && remove) && button(row.active ? 'Archive' : 'Restore', async () => {
          if (row.active && !(await confirmBox(`Move ${row.name} to the archive? Its registers are kept, and you can restore it.`, 'Archive'))) return;
          change('PUT', `${resource}/${row.id}`, { name: row.name, active: !row.active });
        })));
  return page(title, back, resource === 'subjects' && h('p', { class: 'muted' }, 'Only theory subjects taught by several departments. Their attendance is counted separately from any department.'), active(rows).map(card),
    archive(rows.filter(r => !r.active).map(card)),
    form('Add', async () => { await api('PUT', `${resource}/${newId()}`, { name: name.value }); await store.refresh(); render(); }, field('New name', name)));
}

const batchesScreen = () => namesScreen('Batches', '#/more', 'batches', data().batches, '2022-23', b => {
  const n = data().students.filter(s => s.batch_id === b.id && s.active).length;
  return [h('span', {}, `${n} students`), h('a', { href: `#/batch/${b.id}` }, n ? 'Students' : 'Add students')];
}, removeBatch);

/** Say exactly what will happen, then delete or archive. The server decides again when it acts. */
async function removeBatch(b) {
  try {
    const { registers } = await api('GET', `batches/${b.id}`);
    const n = data().students.filter(s => s.batch_id === b.id).length;
    if (registers && !b.active) { toast(`${b.name} has attendance, so it stays in the archive.`); return; }
    if (!(await confirmBox(registers
      ? `Attendance has been taken for ${b.name}, so it moves to the archive. Its registers are kept, and you can restore it.`
      : `Delete ${b.name} and its ${people(n)} forever? No attendance has been taken for it. Its rosters are deleted too.`, registers ? 'Move to archive' : 'Delete forever'))) return;
    const { deleted } = await api('DELETE', `batches/${b.id}`);
    await store.refresh();
    toast(deleted ? `${b.name} is deleted.` : `${b.name} is in the archive.`);
    render();
  } catch (e) { if (!signedOut(e)) toast(e.message); }
}

async function removeStudents(batchId, ids) {
  try {
    const { used } = await api('GET', `batches/${batchId}`);
    const kept = ids.filter(x => used.includes(x)).length;
    const gone = ids.length - kept;
    if (!gone && !ids.some(x => byId(data().students, x)?.active)) { toast('This student has attendance, so they stay in the archive.'); return; }
    if (!(await confirmBox([
      gone && `Delete ${people(gone)} forever? No attendance has been taken for them.`,
      kept && `${people(kept)} with attendance will move to the archive, where you can restore them. Their past marks are kept.`,
    ].filter(Boolean).join(' '), gone ? 'Delete' : 'Move to archive'))) return;
    const r = await api('DELETE', `students/${batchId}`, { ids });
    await store.refresh();
    toast([r.deleted && `${people(r.deleted)} deleted.`, r.archived && `${people(r.archived)} moved to the archive.`].filter(Boolean).join(' '));
    go(`#/batch/${batchId}`);
  } catch (e) { if (!signedOut(e)) toast(e.message); }
}

/** Choose many students at once: by block, by range, or by tapping numbers. */
function pickScreen(id) {
  const batch = byId(data().batches, id);
  if (!batch) return page('Batch', '#/batches', h('p', {}, 'That batch does not exist.'));
  const students = rosterFor(data(), id);
  const chosen = new Set();
  const range = h('input', { placeholder: '78-154 or O9-O77' });
  const count = h('div', { class: 'count', 'aria-live': 'polite' });
  const remove = button('Delete', () => removeStudents(id, [...chosen]), 'danger');
  const slot = h('div');
  const paint = () => { count.replaceChildren(h('span', {}, h('b', {}, chosen.size), ' chosen')); remove.disabled = !chosen.size; };
  const draw = () => {
    slot.replaceChildren(...numberGrid(students, x => chosen.has(x), x => { if (!chosen.delete(x)) chosen.add(x); paint(); }, ['chosen', 'not chosen']).flat(Infinity).filter(Boolean));
    paint();
  };
  const pick = list => { list.forEach(s => chosen.add(s.id)); draw(); };
  draw();
  return h('div', { class: 'shell' },
    h('header', {}, h('a', { class: 'back', href: `#/batch/${id}`, 'aria-label': 'Back' }, '‹'), h('h1', {}, `Delete from ${batch.name}`)),
    h('main', {}, h('p', { class: 'muted' }, 'Tap the students to delete. Those with attendance move to the archive instead.'),
      h('div', { class: 'row' }, button('All regular', () => pick(students.filter(s => !s.odd))),
        students.some(s => s.odd) && button('All odd batch', () => pick(students.filter(s => s.odd))),
        button('Clear', () => { chosen.clear(); draw(); })),
      h('div', { class: 'row end' }, field('Choose a range', range), button('Choose', () => {
        const { students: wanted, errors } = parseStudents(range.value.replace(/,/g, '\n'), 0);
        if (errors.length) { toast(errors[0]); return; }
        const rolls = new Set(wanted.map(w => w.roll));
        const found = students.filter(s => rolls.has(s.roll));
        toast(`${found.length} chosen from that range.`);
        range.value = '';
        pick(found);
      })), slot),
    h('footer', {}, count, remove));
}
const subjectsScreen = () => namesScreen('Shared subjects', '#/more', 'subjects', data().subjects, 'Research Methodology', null);
const departmentsScreen = () => namesScreen('Departments', '#/more', 'departments', data().departments, 'Department name', d => h('span', {}, `${data().teachers.filter(t => t.active && t.department_id === d.id).length} teachers`));

function batchScreen(id) {
  const batch = byId(data().batches, id);
  if (!batch) return page('Batch', '#/batches', h('p', {}, 'That batch does not exist.'));
  const students = sortStudents(data().students.filter(s => s.batch_id === id));
  const adder = (title, odd, placeholder, hint) => {
    const text = h('textarea', { rows: 4, required: true, placeholder });
    return h('details', { open: !students.length }, h('summary', {}, title), form('Save list', async () => {
      const { students: rows, errors } = parseStudents(text.value, odd);
      if (errors.length) throw new Error(errors.slice(0, 3).join(' '));
      // An existing number keeps its block; warn rather than silently ignore the other one.
      const clash = rows.find(r => students.some(s => s.roll === r.roll && s.odd !== odd));
      if (clash) throw new Error(`${clash.roll} is already in the ${odd ? 'regular' : 'odd-batch'} list.`);
      // Listing a number again brings it back if it was archived.
      await api('PUT', `students/${id}`, { students: rows.map(r => ({ ...r, active: true })) });
      await store.refresh();
      toast(`${rows.length} saved.`);
      render();
    }, field('Numbers, one per line, or a range', text, hint)));
  };
  const renumberForm = () => {
    const from = h('input', { required: true, placeholder: '01-09' });
    const to = h('input', { required: true, placeholder: 'O1-O9', autocapitalize: 'characters' });
    return h('details', {}, h('summary', {}, 'Change roll numbers'), form('Change numbers', async () => {
      const rows = renumber(from.value, to.value, students);
      const show = rows.map(r => { const s = byId(students, r.id); return `${s.roll} → ${r.roll}${s.name ? ` ${s.name}` : ''}`; });
      const dlg = h('div', {}, h('p', {}, `Change ${people(rows.length)}? Their attendance and clinical batch stay with them.`), h('ul', {}, show.map(x => h('li', {}, x))));
      if (!(await confirmBox(dlg, 'Change'))) return;
      await api('PUT', `rolls/${id}`, { students: rows });
      await store.refresh();
      toast(`${rows.length} changed.`);
      render();
    }, field('Numbers now', from), field('New numbers', to, 'In the same order. For the odd batch use the letter O, not zero.')));
  };
  const line = s => h('div', { class: `card item ${s.active ? '' : 'past'}` }, h('div', {}, h('strong', {}, s.roll), h('span', {}, s.name || 'No name yet')),
    h('div', { class: 'row' },
      button('Edit', () => {
        const roll = h('input', { maxLength: 15, required: true, value: s.roll, autocapitalize: 'characters' });
        const input = h('input', { maxLength: 80, value: s.name });
        const dlg = dialog(form('Save', async () => { await api('PUT', `rolls/${id}`, { students: [{ id: s.id, roll: roll.value, name: input.value }] }); await store.refresh(); dlg.close(); render(); },
          field('Roll number', roll, 'Attendance already taken stays with the student.'), field('Name', input)), button('Cancel', () => dlg.close()));
      }),
      button('Delete', () => removeStudents(id, [s.id]), 'danger'),
      !s.active && button('Restore', () => change('PUT', `students/${id}`, { students: [{ roll: s.roll, odd: s.odd, active: true }] }))));
  return page(batch.name, '#/batches',
    adder('Add regular students or names', 0, '1-77', 'To add names later, paste two columns from Excel: number, then name.'),
    adder('Add odd-batch students or names', 1, 'O1-O9', 'Start their numbers with a letter so they never clash with the regular ones.'),
    students.length > 0 && renumberForm(),
    h('h2', {}, people(active(students).length)),
    active(students).length > 0 && link('Delete several at once', `#/pick/${id}`),
    active(students).map(line),
    archive(students.filter(s => !s.active).map(line)));
}

function teachersScreen() {
  const d = data();
  const edit = t => {
    const s = { department: t?.department_id ?? store.me.department_id };
    const name = h('input', { required: true, maxLength: 80, value: t?.name ?? '' });
    const pin = h('input', { inputMode: 'numeric', maxLength: 6, required: !t, autocomplete: 'off' });
    const mine = t?.id === store.me.id;
    const role = select([['teacher', 'Teacher'], ['deo', 'Data entry operator'], ['admin', 'Admin']], t?.admin ? 'admin' : t?.deo ? 'deo' : 'teacher');
    const dlg = dialog(form(t ? 'Save' : 'Add account', async () => {
      await api('PUT', `teachers/${t?.id ?? newId()}`, { name: name.value, department_id: s.department, admin: role.value === 'admin', deo: role.value === 'deo', active: t?.active ?? 1, ...(pin.value ? { pin: pin.value } : {}) });
      await store.refresh();
      dlg.close();
      toast(pin.value ? `Tell ${name.value} the PIN. They choose their own at first sign-in.` : 'Saved.');
      render();
    }, field('Name', name, 'They type this name to sign in.'),
    field('Department', select(active(d.departments).map(x => [x.id, x.name]), s.department, v => { s.department = v; })),
    !mine && field(t ? 'New 6-digit PIN' : 'First 6-digit PIN', pin, t ? 'Only if they forgot theirs.' : null),
    !mine && field('Account type', role, 'An operator enters clinical attendance for the teachers of this department only. An admin sees every department and manages the lists.')), button('Cancel', () => dlg.close()));
  };
  return page('Teachers and operators', '#/more', button('Add a teacher or operator', () => edit(null), 'primary'),
    d.teachers.map(t => h('div', { class: `card item ${t.active ? '' : 'past'}` },
      h('div', {}, h('strong', {}, t.name), h('span', {}, `${nameOf(d.departments, t.department_id)}${t.admin ? ', admin' : t.deo ? ', data entry operator' : ''}`), t.must_change_pin && t.active ? h('span', { class: 'muted' }, 'Has not signed in with their own PIN yet') : null),
      h('div', { class: 'row' }, button('Edit', () => edit(t)),
        t.id !== store.me.id && button(t.active ? 'Remove' : 'Restore', async () => {
          if (t.active && !(await confirmBox(`Remove ${t.name}? They are signed out, and their registers are kept.`, 'Remove'))) return;
          change('PUT', `teachers/${t.id}`, { name: t.name, department_id: t.department_id, admin: t.admin, deo: t.deo, active: !t.active });
        })))));
}

// ----------------------------------------------------------------- router

const SCREENS = {
  '': homeScreen, new: (kind, batch, group) => newClassScreen(kind === 'theory' && !store.me.deo ? 'theory' : 'clinical', batch, group), mark: markScreen, register: registerScreen,
  registers: registersScreen, reports: reportsScreen, roster: rosterScreen, 'edit-roster': needAdmin(editRosterScreen), 'upload-roster': needAdmin(uploadRosterScreen), more: moreScreen, pin: () => changePinScreen(false),
  batches: needAdmin(batchesScreen), batch: needAdmin(batchScreen), pick: needAdmin(pickScreen), teachers: needAdmin(teachersScreen), departments: needAdmin(departmentsScreen), subjects: needAdmin(subjectsScreen), syllabus: needAdmin(syllabusScreen),
};

function render() {
  document.querySelectorAll('dialog').forEach(d => d.close());
  const [, name = '', ...args] = location.hash.split('/');
  let screen;
  if (gate === 'needs_setup') screen = setupScreen(true);
  else if (gate === 'change_pin') screen = changePinScreen(true);
  else if (gate) screen = name === 'setup' ? setupScreen(false) : signInScreen();
  else if (!store.data) return;
  else screen = (SCREENS[name] ?? homeScreen)(...args);
  app.replaceChildren(screen);
}

window.addEventListener('hashchange', () => {
  if (Date.now() - toastAt > 1000) hideToast(); // a message belongs to the screen it was shown for
  render();
  scrollTo(0, 0);
});
window.addEventListener('online', () => sync());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !gate) sync(); });
navigator.serviceWorker?.register('/sw.js').catch(() => {});

render();
sync();
