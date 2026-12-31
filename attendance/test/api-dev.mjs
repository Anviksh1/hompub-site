// The API against a real local Worker and database: npm run test:api
import assert from 'node:assert/strict';
import { SETUP_CODE, startServer } from './dev-server.mjs';

const { base, stop } = await startServer(8931);
const today = new Date().toISOString().slice(0, 10);
const id = () => crypto.randomUUID();

function client() {
  let cookie = '';
  return async (method, path, body, headers = {}) => {
    const r = await fetch(`${base}/api/${path}`, {
      method, headers: { ...(cookie ? { cookie } : {}), ...(method === 'GET' ? {} : { origin: base }), ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: r.status, ...(await r.json()) };
  };
}
const ok = r => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };
const no = (r, status, code) => { assert.equal(r.status, status, JSON.stringify(r)); if (code) assert.equal(r.error, code); return r; };
const step = async (name, fn) => { await fn(); console.log(`ok  ${name}`); };

try {
  const admin = client(); const asha = client(); const ravi = client(); const mira = client();
  let boot; let med; const surg = id(); const b22 = id(); const b23 = id();

  await step('setup needs the code, once', async () => {
    no(await admin('GET', 'bootstrap'), 401, 'needs_setup');
    no(await admin('POST', 'setup', { code: 'wrong', name: 'Head', department: 'Medicine', pin: '482913' }), 401, 'wrong_code');
    ok(await admin('POST', 'setup', { code: SETUP_CODE, name: 'Dr. Head', department: 'Medicine', pin: '482913' }));
    no(await client()('POST', 'setup', { code: SETUP_CODE, name: 'Intruder', department: 'X', pin: '482913' }), 400);
    no(await client()('GET', 'bootstrap'), 401, 'sign_in');
    boot = ok(await admin('GET', 'bootstrap'));
    med = boot.me.department_id;
  });

  await step('writes from another site are refused', async () => {
    no(await admin('PUT', `departments/${surg}`, { name: 'Surgery' }, { origin: 'https://evil.example' }), 403, 'bad_origin');
  });

  await step('departments, batches, students, teachers', async () => {
    ok(await admin('PUT', `departments/${surg}`, { name: 'Surgery' }));
    ok(await admin('PUT', `batches/${b22}`, { name: '2022-23' }));
    ok(await admin('PUT', `batches/${b23}`, { name: '2023-24' }));
    const range = (n, p = '', odd = 0) => Array.from({ length: n }, (_, i) => ({ roll: `${p}${i + 1}`, odd }));
    ok(await admin('PUT', `students/${b22}`, { students: range(77) }));
    ok(await admin('PUT', `students/${b22}`, { students: range(8, 'O', 1) }));
    ok(await admin('PUT', `students/${b23}`, { students: range(96) }));
    ok(await admin('PUT', `students/${b22}`, { students: [{ roll: '1', odd: 0, name: 'Asha R' }] }));
    ok(await admin('PUT', `students/${b22}`, { students: [{ roll: '1', odd: 0, active: false }] }));
    boot = ok(await admin('GET', 'bootstrap'));
    assert.equal(boot.students.filter(s => s.batch_id === b22).length, 85);
    const one = boot.students.find(s => s.batch_id === b22 && s.roll === '1');
    assert.deepEqual([one.name, one.active, one.odd], ['Asha R', 0, 0]); // neither change undid the other
    ok(await admin('PUT', `students/${b22}`, { students: [{ roll: '1', odd: 0, active: true }] }));
    for (const [name, d] of [['Asha', med], ['Ravi', med], ['Mira', surg]]) ok(await admin('PUT', `teachers/${id()}`, { name, department_id: d, pin: '739154' }));
    no(await admin('PUT', `teachers/${id()}`, { name: 'dr asha', department_id: med, pin: '739154' }), 400);
    no(await admin('PUT', `departments/${surg}`, { name: 'Surgery', active: false }), 400);
  });

  await step('a first PIN must be replaced before anything else', async () => {
    for (const [c, name] of [[asha, 'Dr Asha'], [ravi, 'Ravi'], [mira, 'Mira']]) {
      ok(await c('POST', 'login', { name, pin: '739154' }));
      no(await c('GET', 'bootstrap'), 403, 'change_pin');
      no(await c('POST', 'pin', { current: '000000', next: '260815' }), 400, 'wrong_pin');
      ok(await c('POST', 'pin', { current: '739154', next: '260815' }));
      ok(await c('GET', 'bootstrap'));
    }
  });

  const roster = boot.students.filter(s => s.batch_id === b22).map(s => s.id);
  const theory = { version: 0, department_id: med, batch_id: b22, kind: 'theory', group_id: null, date: today, time: '10:00', topic: 'Fevers', roster, absent: [roster[3]], remarks: { [roster[3]]: 'ill', [roster[4]]: 'not absent' } };
  const r1 = id();

  await step('teachers see only their department and cannot do admin work', async () => {
    const b = ok(await mira('GET', 'bootstrap'));
    assert.equal(b.teachers.length, 1);
    no(await mira('PUT', `batches/${id()}`, { name: 'x' }), 403);
    no(await mira('PUT', `students/${b22}`, { students: [{ roll: '99', odd: 0 }] }), 403);
    no(await mira('PUT', `teachers/${id()}`, { name: 'x', department_id: surg, pin: '739154' }), 403);
    no(await mira('PUT', 'settings', { low_percent: 10 }), 403);
    no(await mira('PUT', `registers/${id()}`, theory), 403);
    no(await mira('GET', `registers?department=${med}&from=${today}&to=${today}`), 403);
  });

  await step('save, resend, edit, conflict', async () => {
    const saved = ok(await asha('PUT', `registers/${r1}`, theory)).register;
    assert.deepEqual(saved.remarks, { [roster[3]]: 'ill' });
    assert.equal(ok(await asha('PUT', `registers/${r1}`, theory)).register.version, 1); // reply lost, sent again
    const edited = ok(await asha('PUT', `registers/${r1}`, { ...theory, version: 1, absent: [roster[5]] })).register;
    assert.equal(edited.version, 2);
    const c = no(await asha('PUT', `registers/${r1}`, { ...theory, version: 1, absent: [] }), 409, 'conflict');
    assert.equal(c.current.version, 2);
    const { changes } = ok(await ravi('GET', `registers/${r1}/changes`));
    assert.equal(changes.length, 1); // the refused edit left no trace
    assert.deepEqual(changes[0].before.absent, [roster[3]]);
    no(await mira('GET', `registers/${r1}/changes`), 403);
  });

  await step('only the teacher who took it, or an admin, can change it', async () => {
    no(await ravi('PUT', `registers/${r1}`, { ...theory, version: 2, absent: [] }), 403);
    no(await ravi('DELETE', `registers/${r1}`, { version: 2 }), 403);
    ok(await admin('PUT', `registers/${r1}`, { ...theory, version: 2, absent: [] }));
  });

  await step('the same class twice is caught, even at the same moment', async () => {
    const dup = no(await ravi('PUT', `registers/${id()}`, theory), 409, 'duplicate');
    assert.match(dup.message, /Asha already took/);
    ok(await ravi('PUT', `registers/${id()}`, { ...theory, time: '14:00', allow_duplicate: true }));
    const both = await Promise.all([asha, ravi].map(c => c('PUT', `registers/${id()}`, { ...theory, date: '2026-01-05' })));
    assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
  });

  await step('bad registers are refused', async () => {
    const other = boot.students.find(s => s.batch_id === b23).id;
    for (const bad of [{ absent: [other] }, { roster: [...roster, other] }, { roster: [], absent: [] }, { date: '2099-01-01' }, { date: '2026-02-30' }, { time: '25:00' }, { kind: 'lab' }]) {
      no(await asha('PUT', `registers/${id()}`, { ...theory, ...bad, allow_duplicate: true }), 400);
    }
  });

  await step('groups and postings', async () => {
    const g = id(); const p = id();
    ok(await asha('PUT', `groups/${g}`, { department_id: med, batch_id: b22, name: 'Group A', members: roster.slice(0, 20) }));
    no(await mira('PUT', `groups/${g}`, { name: 'Stolen', members: [] }), 403);
    no(await mira('PUT', `postings/${id()}`, { group_id: g, from_date: today, to_date: today }), 403);
    no(await asha('PUT', `postings/${p}`, { group_id: g, from_date: '2026-01-10', to_date: '2026-01-01' }), 400);
    ok(await asha('PUT', `postings/${p}`, { group_id: g, from_date: today, to_date: today }));
    no(await mira('DELETE', `postings/${p}`), 403);
    const c = ok(await ravi('PUT', `registers/${id()}`, { ...theory, kind: 'clinical', group_id: g, roster: roster.slice(0, 20), absent: [], remarks: {} })).register;
    assert.equal(c.group_name, 'Group A');
    assert.equal(ok(await asha('GET', 'bootstrap')).postings.length, 1);
    assert.equal(ok(await mira('GET', 'bootstrap')).groups.length, 0);
    ok(await asha('DELETE', `postings/${p}`));
  });

  await step('deleting', async () => {
    no(await admin('DELETE', `registers/${r1}`, { version: 1 }), 409, 'conflict');
    ok(await admin('DELETE', `registers/${r1}`, { version: 3 }));
    const { registers } = ok(await asha('GET', `registers?department=${med}&batch=${b22}&from=${today}&to=${today}`));
    assert.ok(!registers.some(r => r.id === r1));
    no(await asha('PUT', `registers/${r1}`, { ...theory, version: 3 }), 409, 'deleted');
  });

  await step('deleting students and batches: gone if unused, archived if attendance was taken', async () => {
    const wrong = id();
    ok(await admin('PUT', `batches/${wrong}`, { name: 'Wrong' }));
    ok(await admin('PUT', `students/${wrong}`, { students: Array.from({ length: 154 }, (_, i) => ({ roll: String(i + 1), odd: 0 })) }));
    const ids = async b => ok(await admin('GET', 'bootstrap')).students.filter(s => s.batch_id === b).map(s => s.id);
    const all = await ids(wrong);
    no(await asha('DELETE', `students/${wrong}`, { ids: all }), 403);
    no(await asha('DELETE', `batches/${wrong}`), 403);
    const g = id();
    ok(await asha('PUT', `groups/${g}`, { department_id: med, batch_id: wrong, name: 'G', members: all.slice(75, 80) }));
    const r = ok(await admin('DELETE', `students/${wrong}`, { ids: [...all.slice(77), roster[0]] })); // roster[0] is in another batch
    assert.deepEqual([r.deleted, r.archived], [77, 0]);
    assert.ok((await ids(b22)).includes(roster[0]));
    assert.deepEqual(ok(await asha('GET', 'bootstrap')).groups.find(x => x.id === g).members, all.slice(75, 77));

    // A phone that was offline still lists deleted students: the rest of its register is kept.
    const late = ok(await asha('PUT', `registers/${id()}`, { ...theory, batch_id: wrong, roster: all.slice(70, 90), absent: [all[71], all[85]], remarks: { [all[85]]: 'x' } })).register;
    assert.deepEqual([late.roster, late.absent, late.remarks], [all.slice(70, 77), [all[71]], {}]);
    no(await asha('PUT', `registers/${id()}`, { ...theory, date: '2026-02-02', batch_id: wrong, roster: all.slice(80), absent: [], remarks: {} }), 400);

    assert.deepEqual(ok(await admin('GET', `batches/${wrong}`)), { status: 200, registers: 1, used: all.slice(70, 77) });
    const mixed = ok(await admin('DELETE', `students/${wrong}`, { ids: all.slice(65, 77) }));
    assert.deepEqual([mixed.deleted, mixed.archived], [5, 7]);
    assert.equal(ok(await admin('DELETE', `batches/${wrong}`)).deleted, false);
    assert.equal(ok(await admin('GET', 'bootstrap')).batches.find(b => b.id === wrong).active, 0);

    const p = id(); const g2 = id(); const some = (await ids(b23)).slice(0, 3);
    ok(await asha('PUT', `groups/${g2}`, { department_id: med, batch_id: b23, name: 'G2', members: some }));
    ok(await asha('PUT', `postings/${p}`, { group_id: g2, from_date: today, to_date: today }));
    assert.equal(ok(await admin('DELETE', `batches/${b23}`)).deleted, true);
    const after = ok(await admin('GET', 'bootstrap'));
    assert.ok(!after.batches.some(b => b.id === b23) && !after.students.some(s => s.batch_id === b23) && !after.groups.some(x => x.id === g2) && !after.postings.some(x => x.id === p));
  });

  await step('a removed teacher and a reset PIN sign that teacher out', async () => {
    const t = Object.fromEntries(ok(await admin('GET', 'bootstrap')).teachers.map(x => [x.name, x]));
    ok(await admin('PUT', `teachers/${t.Mira.id}`, { ...t.Mira, active: false }));
    no(await mira('GET', 'bootstrap'), 401, 'sign_in');
    ok(await admin('PUT', `teachers/${t.Ravi.id}`, { ...t.Ravi, pin: '517204' }));
    no(await ravi('GET', 'bootstrap'), 401, 'sign_in');
    no(await admin('PUT', `teachers/${boot.me.id}`, { ...t['Dr. Head'], admin: 0 }), 400);
  });

  await step('guessing a PIN is stopped, even in parallel, and the right PIN then waits too', async () => {
    const tries = await Promise.all(Array.from({ length: 12 }, (_, i) => client()('POST', 'login', { name: 'Asha', pin: `90000${i % 10}` })));
    assert.ok(tries.filter(r => r.status === 401).length <= 5);
    no(await client()('POST', 'login', { name: 'Asha', pin: '260815' }), 429, 'locked');
    ok(await asha('GET', 'bootstrap')); // someone already signed in is not affected
  });

  await step('the setup code resets an admin PIN and signs out the old session', async () => {
    ok(await client()('POST', 'setup', { code: SETUP_CODE, name: 'head', pin: '604731' }));
    no(await admin('GET', 'bootstrap'), 401, 'sign_in');
    ok(await admin('POST', 'login', { name: 'Head', pin: '604731' }));
  });
  console.log('All API checks passed.');
} finally {
  await stop();
}
