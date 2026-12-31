// The page: screens, navigation and forms. Text is only ever set as text (h()), never as HTML.

import {
  classTime, classTitle, describeChange, isLow, localDate, newId, parseStudents, postedOn, rosterFor,
  shareText, showDate, sortStudents, summarise,
} from './logic.js';
import { api, store } from './store.js';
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
const myRegister = r => store.me.admin || !r.teacher_id || r.teacher_id === store.me.id;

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

const TABS = [['#/', 'Home'], ['#/registers', 'Registers'], ['#/reports', 'Reports'], ['#/postings', 'Postings'], ['#/more', 'More']];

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
      h('span', { class: 'muted' }, r.problem ? r.problem.message : r.waiting ? 'Waiting for internet' : r.teacher_name)),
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
    ? h('div', { class: 'row big' }, link('Theory class', '#/new/theory', 'primary'), link('Clinical class', '#/new/clinical', 'primary'))
    : h('div', { class: 'card' }, h('p', {}, 'There are no batches yet.'),
      store.me.admin ? link('Add the first batch', '#/batches', 'primary') : h('p', {}, 'Ask your admin to add them.'));
  return page(showDate(today), null,
    h('p', { class: 'muted' }, `${store.me.name}, ${nameOf(d.departments, store.me.department_id)}`),
    draft && h('div', { class: 'card notice' }, h('p', {}, `Unfinished: ${classTitle(draft)}, ${nameOf(d.batches, draft.batch_id)}, ${showDate(draft.date)}`),
      h('div', { class: 'row' }, button('Discard', async () => { if (await confirmBox('Discard the unfinished register?', 'Discard')) { store.draft = null; render(); } }), link('Continue', '#/mark', 'primary'))),
    start,
    posted.length > 0 && [h('h2', {}, 'Posted with you today'), posted.map(({ group, posting }) => h('a', { class: 'card item', href: `#/new/clinical/${group.id}` },
      h('div', {}, h('strong', {}, `${group.name} · ${nameOf(d.batches, group.batch_id)}`), h('span', {}, `${rosterFor(d, group.batch_id, group).length} students, until ${showDate(posting.to_date)}`)),
      h('span', { class: 'chevron', 'aria-hidden': 'true' }, '›')))],
    problems.length > 0 && [h('h2', {}, 'Needs your attention'), problems.map(registerCard)],
    h('h2', {}, 'Taken today'),
    todays.length ? todays.map(registerCard) : h('p', { class: 'muted' }, 'No classes marked yet.'));
}

// ------------------------------------------------------------- add a class

function newClassScreen(kind, groupId) {
  const d = data();
  const departments = active(d.departments);
  const chosen = groupId && byId(d.groups, groupId);
  const s = {
    department: chosen?.department_id ?? store.me.department_id,
    batch: chosen?.batch_id ?? localStorage.getItem('att.batch') ?? '',
    group: chosen?.id ?? null, // null = follow the posting; '' = whole batch
  };
  const date = h('input', { type: 'date', required: true, value: localDate(), max: localDate(), onchange: () => draw() });
  const time = h('input', { type: 'time', required: true, value: classTime() });
  const topic = h('input', { maxLength: 200, placeholder: 'Optional' });
  const batches = active(d.batches);
  if (!batches.length) return page('Add class', '#/', h('p', {}, 'There are no batches yet.'));
  const slot = h('div');
  let roster = [];

  function draw() {
    if (!byId(batches, s.batch)) s.batch = batches[0].id;
    const groups = active(d.groups).filter(g => g.department_id === s.department && g.batch_id === s.batch);
    const posted = date.value ? postedOn(d, s.department, date.value).filter(p => p.group.batch_id === s.batch) : [];
    const groupNow = kind === 'theory' ? '' : s.group !== null && (s.group === '' || byId(groups, s.group)) ? s.group : posted[0]?.group.id ?? '';
    roster = rosterFor(d, s.batch, groupNow && byId(groups, groupNow));
    slot.replaceChildren(
      store.me.admin && departments.length > 1 ? field('Department', select(departments.map(x => [x.id, x.name]), s.department, v => { s.department = v; s.group = null; draw(); })) : '',
      field('Batch', select(batches.map(b => [b.id, b.name]), s.batch, v => { s.batch = v; s.group = null; draw(); })),
      kind === 'clinical' ? field('Group', select([...groups.map(g => [g.id, posted.some(p => p.group.id === g.id) ? `${g.name} (posted)` : g.name]), ['', 'Whole batch']], groupNow, v => { s.group = v; draw(); }),
        posted.length ? null : groups.length ? 'No group of this batch is posted on this date. Choose one.' : 'Your department has no groups yet. Add them under Postings.') : '',
      h('p', { class: 'muted' }, `${roster.length} students`));
    s.groupNow = groupNow;
  }
  draw();
  return page(kind === 'theory' ? 'Theory class' : 'Clinical class', '#/',
    form('Mark attendance', async () => {
      if (!roster.length) throw new Error('This list has no students yet.');
      if (store.draft && !(await confirmBox('You have an unfinished register. Discard it and start this one?', 'Discard it'))) return;
      localStorage.setItem('att.batch', s.batch);
      store.draft = {
        id: newId(), version: 0, department_id: s.department, batch_id: s.batch, kind,
        group_id: s.groupNow || null, group_name: s.groupNow ? nameOf(d.groups, s.groupNow) : '',
        date: date.value, time: time.value, topic: topic.value.trim(), roster: roster.map(x => x.id), absent: [], remarks: {},
      };
      go('#/mark');
    }, slot, h('div', { class: 'row' }, field('Date', date), field('Time', time)), field('Topic', topic)));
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
    const remarks = away.map(s => [s, h('input', { maxLength: 100, value: draft.remarks[s.id] || '', placeholder: 'Remark (optional)', 'aria-label': `Remark for ${s.roll}` })]);
    const keep = () => {
      Object.assign(draft, { date: date.value, time: time.value, topic: topic.value.trim(), remarks: Object.fromEntries(remarks.filter(([, i]) => i.value.trim()).map(([s, i]) => [s.id, i.value.trim()])) });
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
      h('div', { class: 'row' }, field('Date', date), field('Time', time)), field('Topic', topic),
      remarks.length > 0 && h('div', { class: 'absentees' }, remarks.map(([s, input]) => h('div', {}, h('b', {}, s.roll), h('div', {}, s.name && h('span', {}, s.name), input))))),
      button('Back to the numbers', () => { keep(); d.close(); }));
  }

  // The same class, already saved by someone: say so before the marking, not after it.
  const twin = draft.version === 0 && store.registers().find(r => r.id !== draft.id && r.date === draft.date && r.kind === draft.kind
    && r.batch_id === draft.batch_id && r.department_id === draft.department_id && (r.group_id ?? null) === draft.group_id);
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
  const message = shareText(r, { batch: nameOf(d.batches, r.batch_id), department: nameOf(d.departments, r.department_id), students: d.students });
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
      history.replaceChildren(h('ul', { class: 'history' }, h('li', {}, `Taken by ${r.teacher_name}, ${new Date(r.created_at).toLocaleString()}`),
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
      h('p', {}, `${showDate(r.date)}, ${r.time}`), r.topic && h('p', {}, `Topic: ${r.topic}`),
      h('p', { class: 'count' }, h('span', {}, 'Present ', h('b', {}, r.roster.length - r.absent.length)), h('span', { class: 'bad' }, 'Absent ', h('b', {}, r.absent.length))),
      absent.length ? h('ul', { class: 'away' }, absent.map(s => h('li', {}, h('b', {}, s.roll), ' ', s.name, r.remarks[s.id] && h('em', {}, ` ${r.remarks[s.id]}`)))) : h('p', {}, 'No one was absent.'),
      h('p', { class: 'muted' }, r.waiting ? (r.problem ? '' : 'Saved on this phone, waiting to upload.') : `Saved. Taken by ${r.teacher_name}.`)),
    h('div', { class: 'row' }, button('Share on WhatsApp', share, 'primary'), button('Copy text', copy)),
    myRegister(r) && h('div', { class: 'row' }, !r.problem && button('Edit', edit), !r.waiting && button('Delete', remove, 'danger')),
    !r.waiting && [button('Who changed this?', showHistory), history]);
}

// --------------------------------------------------------- list of registers

const monthEnd = month => { const [y, m] = month.split('-').map(Number); return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`; };
const departmentPicker = (value, onchange) => (store.me.admin && active(data().departments).length > 1 ? field('Department', select(active(data().departments).map(x => [x.id, x.name]), value, onchange)) : '');
const view = { department: null, month: null, from: null, to: null, batch: null };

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

function reportsScreen() {
  const d = data();
  view.department ??= store.me.department_id;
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
      ({ registers } = await api('GET', `registers?department=${view.department}&batch=${view.batch}&from=${view.from}&to=${view.to}`));
    } catch (e) {
      if (mine === turn && !signedOut(e)) out.replaceChildren(h('p', { class: 'error' }, `${e.message} Reports need the internet, so that every teacher's classes are counted.`));
      return;
    }
    if (mine !== turn) return;
    const ctx = {
      department: nameOf(d.departments, view.department), batch: nameOf(d.batches, view.batch), from: view.from, to: view.to,
      low: d.low_percent, students: d.students.filter(s => s.batch_id === view.batch), registers,
    };
    const rows = summarise(ctx.students, registers);
    const held = kind => registers.filter(r => r.kind === kind).length;
    const cell = t => h('td', { class: isLow(t, d.low_percent) ? 'low' : '' }, t.held ? [h('b', {}, `${t.percent}%`), h('span', {}, `${t.present}/${t.held}`)] : '–');
    const waiting = store.queue.length;
    out.replaceChildren(
      waiting ? h('p', { class: 'card notice' }, `${waiting} register${waiting > 1 ? 's' : ''} on this phone ${waiting > 1 ? 'are' : 'is'} not uploaded yet, so not counted here.`) : '',
      h('p', {}, `${held('theory')} theory and ${held('clinical')} clinical classes. Below ${d.low_percent}% is highlighted.`),
      registers.length ? h('div', { class: 'row' },
        button('Download Excel', () => download(excelRegister(ctx), `attendance ${ctx.batch} ${ctx.department} ${ctx.from} to ${ctx.to}.xlsx`), 'primary'),
        button('PDF or print', () => print(ctx))) : '',
      registers.length ? h('table', { class: 'summary' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Student'), h('th', {}, 'Theory'), h('th', {}, 'Clinical'))),
        h('tbody', {}, rows.map(row => h('tr', {}, h('th', { scope: 'row' }, h('b', {}, row.student.roll), row.student.name && h('span', {}, row.student.name)), cell(row.theory), cell(row.clinical))))) : '');
  };
  draw();
  const dateInput = key => h('input', { type: 'date', value: view[key], onchange: e => { view[key] = e.target.value; draw(); } });
  return page('Reports', null, h('div', { class: 'card' },
    departmentPicker(view.department, v => { view.department = v; draw(); }),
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

// ------------------------------------------------------ groups and postings

function postingsScreen() {
  const d = data();
  view.department ??= store.me.department_id;
  const today = localDate();
  const groups = active(d.groups).filter(g => g.department_id === view.department);
  const groupIds = new Set(groups.map(g => g.id));
  const label = g => `${g.name} · ${nameOf(d.batches, g.batch_id)}`;
  const postings = d.postings.filter(p => groupIds.has(p.group_id));
  const chosen = { id: groups[0]?.id };
  const from = h('input', { type: 'date', required: true, value: today });
  const to = h('input', { type: 'date', required: true });
  return page('Postings', null, departmentPicker(view.department, v => { view.department = v; render(); }),
    h('h2', {}, 'Groups'),
    groups.map(g => h('a', { class: 'card item', href: `#/group/${g.id}` }, h('div', {}, h('strong', {}, label(g)), h('span', {}, `${rosterFor(d, g.batch_id, g).length} students`)), h('span', { class: 'chevron', 'aria-hidden': 'true' }, '›'))),
    active(d.batches).length ? link('Add a group', '#/group/new') : h('p', { class: 'muted' }, 'Add a batch first.'),
    groups.length > 0 && [
      h('h2', {}, 'Who is posted when'),
      postings.map(p => h('div', { class: `card item ${p.to_date < today ? 'past' : ''}` },
        h('div', {}, h('strong', {}, label(byId(groups, p.group_id))), h('span', {}, `${showDate(p.from_date)} to ${showDate(p.to_date)}`),
          p.from_date <= today && p.to_date >= today && h('span', { class: 'chip' }, 'Posted now')),
        button('Remove', async () => { if (await confirmBox('Remove this posting? Registers already taken are kept.', 'Remove')) change('DELETE', `postings/${p.id}`, {}, 'Posting removed.'); }))),
      form('Add posting', async () => {
        await api('PUT', `postings/${newId()}`, { group_id: chosen.id, from_date: from.value, to_date: to.value });
        await store.refresh();
        toast('Posting added.');
        render();
      }, field('Group', select(groups.map(g => [g.id, label(g)]), chosen.id, v => { chosen.id = v; })), h('div', { class: 'row' }, field('First day', from), field('Last day', to)))]);
}

function groupScreen(id) {
  const d = data();
  const existing = id !== 'new' && byId(d.groups, id);
  if (id !== 'new' && !existing) return page('Group', '#/postings', h('p', {}, 'That group no longer exists.'));
  const batches = active(d.batches);
  const g = existing ? { ...existing } : { id: newId(), department_id: view.department ?? store.me.department_id, batch_id: batches[0]?.id, name: '', members: [] };
  const members = new Set(g.members);
  const name = h('input', { required: true, maxLength: 40, value: g.name, placeholder: 'Group A' });
  const quick = h('input', { placeholder: '1-20 or O1-O4' });
  const slot = h('div');
  const draw = () => {
    const students = rosterFor(d, g.batch_id);
    const count = h('p', { class: 'muted' });
    const paint = () => { count.textContent = `${students.filter(s => members.has(s.id)).length} chosen. Tap a number to add or remove it.`; };
    paint();
    slot.replaceChildren(count, ...numberGrid(students, x => members.has(x), x => { if (!members.delete(x)) members.add(x); paint(); }, ['in the group', 'not in the group']).flat(Infinity).filter(Boolean));
  };
  const addRange = () => {
    const { students: wanted, errors } = parseStudents(quick.value.replace(/,/g, '\n'), 0);
    const inBatch = new Map(rosterFor(d, g.batch_id).map(s => [s.roll, s.id]));
    const missing = wanted.filter(w => !inBatch.has(w.roll)).map(w => w.roll);
    if (errors.length) { toast(errors[0]); return; }
    wanted.forEach(w => inBatch.has(w.roll) && members.add(inBatch.get(w.roll)));
    toast(missing.length ? `Not in this batch: ${missing.slice(0, 8).join(', ')}` : `${wanted.length} added.`);
    quick.value = '';
    draw();
  };
  draw();
  const save = async active => {
    await api('PUT', `groups/${g.id}`, { department_id: g.department_id, batch_id: g.batch_id, name: name.value, members: [...members], active });
    await store.refresh();
    toast(active ? 'Group saved.' : 'Group removed.');
    go('#/postings');
  };
  return page(existing ? g.name : 'New group', '#/postings', form('Save group', () => save(true),
    field('Name', name),
    existing ? h('p', {}, nameOf(d.batches, g.batch_id)) : field('Batch', select(batches.map(b => [b.id, b.name]), g.batch_id, v => { g.batch_id = v; members.clear(); draw(); })),
    h('div', { class: 'row end' }, field('Add numbers', quick), button('Add', addRange)), slot),
  existing && button('Remove this group', async () => {
    if (await confirmBox('Remove this group? Registers already taken are kept.', 'Remove')) save(false).catch(e => { if (!signedOut(e)) toast(e.message); });
  }, 'danger'));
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
    store.me.admin && [h('h2', {}, 'Admin'), h('div', { class: 'stack' }, link('Batches and students', '#/batches'), link('Teachers', '#/teachers'), link('Departments', '#/departments')),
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
  return page(title, back, active(rows).map(card),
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
      : `Delete ${b.name} and its ${people(n)} forever? No attendance has been taken for it. Its clinical groups are deleted too.`, registers ? 'Move to archive' : 'Delete forever'))) return;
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
  const line = s => h('div', { class: `card item ${s.active ? '' : 'past'}` }, h('div', {}, h('strong', {}, s.roll), h('span', {}, s.name || 'No name yet')),
    h('div', { class: 'row' },
      button('Name', () => {
        const input = h('input', { maxLength: 80, value: s.name });
        const dlg = dialog(form('Save', async () => { await api('PUT', `students/${id}`, { students: [{ roll: s.roll, odd: s.odd, name: input.value }] }); await store.refresh(); dlg.close(); render(); }, field(`Name of ${s.roll}`, input)), button('Cancel', () => dlg.close()));
      }),
      button('Delete', () => removeStudents(id, [s.id]), 'danger'),
      !s.active && button('Restore', () => change('PUT', `students/${id}`, { students: [{ roll: s.roll, odd: s.odd, active: true }] }))));
  return page(batch.name, '#/batches',
    adder('Add regular students or names', 0, '1-77', 'To add names later, paste two columns from Excel: number, then name.'),
    adder('Add odd-batch students or names', 1, 'O1-O8', 'Start their numbers with a letter so they never clash with the regular ones.'),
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
    const admin = h('input', { type: 'checkbox', checked: !!t?.admin });
    const mine = t?.id === store.me.id;
    const dlg = dialog(form(t ? 'Save' : 'Add teacher', async () => {
      await api('PUT', `teachers/${t?.id ?? newId()}`, { name: name.value, department_id: s.department, admin: admin.checked, active: t?.active ?? 1, ...(pin.value ? { pin: pin.value } : {}) });
      await store.refresh();
      dlg.close();
      toast(pin.value ? `Tell ${name.value} the PIN. They choose their own at first sign-in.` : 'Saved.');
      render();
    }, field('Name', name, 'They type this name to sign in.'),
    field('Department', select(active(d.departments).map(x => [x.id, x.name]), s.department, v => { s.department = v; })),
    !mine && field(t ? 'New 6-digit PIN' : 'First 6-digit PIN', pin, t ? 'Only if they forgot theirs.' : null),
    h('label', { class: 'check' }, admin, 'Admin: sees every department, manages lists')), button('Cancel', () => dlg.close()));
  };
  return page('Teachers', '#/more', button('Add a teacher', () => edit(null), 'primary'),
    d.teachers.map(t => h('div', { class: `card item ${t.active ? '' : 'past'}` },
      h('div', {}, h('strong', {}, t.name), h('span', {}, `${nameOf(d.departments, t.department_id)}${t.admin ? ', admin' : ''}`), t.must_change_pin && t.active ? h('span', { class: 'muted' }, 'Has not signed in with their own PIN yet') : null),
      h('div', { class: 'row' }, button('Edit', () => edit(t)),
        t.id !== store.me.id && button(t.active ? 'Remove' : 'Restore', async () => {
          if (t.active && !(await confirmBox(`Remove ${t.name}? They are signed out, and their registers are kept.`, 'Remove'))) return;
          change('PUT', `teachers/${t.id}`, { name: t.name, department_id: t.department_id, admin: t.admin, active: !t.active });
        })))));
}

// ----------------------------------------------------------------- router

const SCREENS = {
  '': homeScreen, new: (kind, group) => newClassScreen(kind === 'theory' ? 'theory' : 'clinical', group), mark: markScreen, register: registerScreen,
  registers: registersScreen, reports: reportsScreen, postings: postingsScreen, group: groupScreen, more: moreScreen, pin: () => changePinScreen(false),
  batches: needAdmin(batchesScreen), batch: needAdmin(batchScreen), pick: needAdmin(pickScreen), teachers: needAdmin(teachersScreen), departments: needAdmin(departmentsScreen),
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
