// The whole API. Every permission is decided here, never in the page:
//   teacher  reads and writes registers, groups and postings of their own department;
//            changes or deletes only registers they took themselves
//   admin    everything, plus departments, batches, students, teachers and settings

import {
  SESSION, SESSION_COOKIE, SETUP_CODE_MIN,
  checkPin, checkSetupCode, hashPin, ipGroup, keyed, nameKey, originOk, pinProblem,
  randomId, readCookie, readSession, sessionCookie, signSession,
} from './auth';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Secret: typed once to create the first admin, or later to reset an admin's PIN. */
  SETUP_CODE?: string;
  /** Secret: random, never typed. Keys the cookies and the stored PINs. */
  SESSION_KEY?: string;
}

export class ApiError extends Error {
  status: number;
  code: string;
  extra: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

interface Teacher {
  id: string; name: string; department_id: string; admin: number; active: number;
  pin_salt: string; pin_hash: string; pin_version: number; must_change_pin: number;
}

interface RegisterRow {
  id: string; department_id: string; batch_id: string; kind: 'theory' | 'clinical';
  group_id: string | null; group_name: string; date: string; time: string; topic: string;
  teacher_id: string; teacher_name: string; roster: string; absent: string; remarks: string;
  version: number; created_at: number; updated_at: number; deleted_at: number | null;
}

type Body = Record<string, unknown>;

const MINUTE = 60_000;
const DAY = 86_400_000;
const RECENT_DAYS = 45;
const MAX_BODY = 200_000;

// ------------------------------------------------------------- validation

const bad = (message: string) => new ApiError(400, 'bad_input', message);
const notFound = () => new ApiError(404, 'not_found', 'That no longer exists.');
const forbidden = (message = 'Only an admin can do that.') => new ApiError(403, 'forbidden', message);

function text(v: unknown, what: string, max: number, required = true): string {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw bad(`${what} is not valid.`);
  const s = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (required && !s) throw bad(`${what} is needed.`);
  if (s.length > max) throw bad(`${what} is too long (at most ${max} characters).`);
  return s;
}

function idText(v: unknown): string {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{8,40}$/.test(v)) throw bad('Bad id.');
  return v;
}

function dateText(v: unknown, what: string): string {
  if (typeof v === 'string' && /^20\d\d-\d\d-\d\d$/.test(v)) {
    const d = new Date(`${v}T00:00:00Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v) return v;
  }
  throw bad(`${what} is not a valid date.`);
}

function idList(v: unknown): number[] {
  if (!Array.isArray(v) || v.length > 1000 || !v.every(n => Number.isSafeInteger(n) && n > 0)) throw bad('Bad student list.');
  return [...new Set(v as number[])].sort((a, b) => a - b);
}

const flag = (v: unknown) => (v ? 1 : 0);

async function readBody(request: Request): Promise<Body> {
  const raw = await request.text();
  if (raw.length > MAX_BODY) throw new ApiError(413, 'too_big', 'That is too much data at once.');
  try {
    const v = JSON.parse(raw || '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Body;
  } catch { /* fall through */ }
  throw bad('Bad request.');
}

// --------------------------------------------------------- attempt limits

interface Limit { key: string; max: number; windowMs: number }

/**
 * Record an attempt against every limit, or refuse. It is recorded before the PIN is
 * checked and removed on success, so parallel guesses cannot slip past the limit.
 */
async function reserveAttempt(db: D1Database, limits: Limit[], now: number): Promise<string> {
  const count = () => limits.map(l => db.prepare('SELECT COUNT(*) AS n FROM sign_in_attempts WHERE key = ? AND at > ?').bind(l.key, now - l.windowMs));
  const refuse = () => new ApiError(429, 'locked', 'Too many wrong attempts. Wait 15 minutes, or ask your admin.');
  const before = await db.batch<{ n: number }>(count());
  if (before.some((r, i) => r.results[0].n >= limits[i].max)) throw refuse();
  const attempt = randomId();
  const after = await db.batch<{ n: number }>([
    db.prepare('DELETE FROM sign_in_attempts WHERE at < ?').bind(now - DAY),
    ...limits.map(l => db.prepare('INSERT INTO sign_in_attempts (key, at, attempt) VALUES (?, ?, ?)').bind(l.key, now, attempt)),
    ...count(),
  ]);
  if (after.slice(1 + limits.length).some((r, i) => r.results[0].n > limits[i].max)) throw refuse();
  return attempt;
}

async function clearAttempts(db: D1Database, attempt: string, ownKey: string): Promise<void> {
  await db.prepare('DELETE FROM sign_in_attempts WHERE attempt = ? OR key = ?').bind(attempt, ownKey).run();
}

// ----------------------------------------------------------------- router

export async function handleApi(request: Request, env: Env, headers: Headers): Promise<unknown> {
  const url = new URL(request.url);
  const method = request.method;
  const [, , resource = '', id = '', sub = ''] = url.pathname.split('/');
  const secret = env.SESSION_KEY;
  if (!secret || !env.SETUP_CODE || env.SETUP_CODE.length < SETUP_CODE_MIN) {
    throw new ApiError(503, 'not_configured', `The app is not set up yet: SESSION_KEY and a SETUP_CODE of at least ${SETUP_CODE_MIN} characters must be set in Cloudflare.`);
  }
  if (!originOk(method, request.headers.get('Origin'), request.headers.get('Sec-Fetch-Site'), url.origin)) {
    throw new ApiError(403, 'bad_origin', 'This request did not come from the attendance app.');
  }
  const db = env.DB;
  const now = Date.now();
  const body = method === 'GET' ? {} : await readBody(request);
  const route = `${method} ${resource}`;
  const net = await keyed(secret, 'net', ipGroup(request.headers.get('CF-Connecting-IP')));

  const startSession = async (teacherId: string, pinVersion: number, iat = now) => {
    const exp = Math.min(now + SESSION.ttlMs, iat + SESSION.maxMs);
    headers.append('set-cookie', sessionCookie(await signSession(secret, { t: teacherId, pv: pinVersion, iat, exp }), exp - now));
  };

  // ---- without signing in

  if (route === 'POST login') {
    const key = nameKey(text(body.name, 'Your name', 80));
    const pin = text(body.pin, 'Your PIN', 20);
    const ownKey = `n:${await keyed(secret, 'name', key, net)}`;
    const attempt = await reserveAttempt(db, [
      { key: ownKey, max: 5, windowMs: 15 * MINUTE },
      { key: `a:${await keyed(secret, 'name', key)}`, max: 50, windowMs: DAY },
      { key: `i:${net}`, max: 40, windowMs: 15 * MINUTE },
    ], now);
    const t = await db.prepare('SELECT * FROM teachers WHERE name_key = ? AND active = 1').bind(key).first<Teacher>();
    if (!t || !(await checkPin(secret, t.pin_salt, t.pin_hash, pin))) {
      throw new ApiError(401, 'wrong_pin', 'That name and PIN do not match.');
    }
    await clearAttempts(db, attempt, ownKey);
    await startSession(t.id, t.pin_version);
    return { ok: true };
  }

  if (route === 'POST setup') {
    const code = text(body.code, 'The setup code', 200);
    const name = text(body.name, 'Your name', 80);
    const problem = pinProblem(body.pin);
    if (problem) throw bad(problem);
    const ownKey = `s:${net}`;
    const attempt = await reserveAttempt(db, [
      { key: ownKey, max: 5, windowMs: 15 * MINUTE },
      { key: 's:all', max: 50, windowMs: DAY },
    ], now);
    if (!(await checkSetupCode(secret, env.SETUP_CODE, code))) throw new ApiError(401, 'wrong_code', 'That setup code is not right.');
    await clearAttempts(db, attempt, ownKey);
    const pin = await hashPin(secret, body.pin as string);
    const any = await db.prepare('SELECT 1 FROM teachers LIMIT 1').first();
    if (!any) {
      const departmentId = randomId();
      const teacherId = randomId();
      await db.batch([
        db.prepare('INSERT INTO departments (id, name) VALUES (?, ?)').bind(departmentId, text(body.department, 'Your department', 80)),
        db.prepare('INSERT INTO teachers (id, name, name_key, department_id, admin, pin_salt, pin_hash, must_change_pin) VALUES (?, ?, ?, ?, 1, ?, ?, 0)')
          .bind(teacherId, name, nameKey(name), departmentId, pin.salt, pin.hash),
      ]);
      await startSession(teacherId, 1);
      return { ok: true };
    }
    // Already set up: the code resets the PIN of an existing admin, and does nothing else.
    const t = await db.prepare(`UPDATE teachers SET pin_salt = ?, pin_hash = ?, pin_version = pin_version + 1, must_change_pin = 0
      WHERE name_key = ? AND admin = 1 AND active = 1 RETURNING id, pin_version`).bind(pin.salt, pin.hash, nameKey(name)).first<Teacher>();
    if (!t) throw bad('The app is already set up, and no admin has that name.');
    await startSession(t.id, t.pin_version);
    return { ok: true };
  }

  if (route === 'POST logout') {
    headers.append('set-cookie', sessionCookie('', 0));
    return { ok: true };
  }

  // ---- signed in

  const session = await readSession(secret, readCookie(request.headers.get('Cookie'), SESSION_COOKIE), now);
  const me = session && await db.prepare('SELECT * FROM teachers WHERE id = ? AND pin_version = ? AND active = 1').bind(session.t, session.pv).first<Teacher>();
  if (!session || !me) {
    const any = await db.prepare('SELECT 1 FROM teachers LIMIT 1').first();
    throw new ApiError(401, any ? 'sign_in' : 'needs_setup', 'Sign in again.');
  }
  if (session.exp - now < SESSION.ttlMs / 2) await startSession(me.id, me.pin_version, session.iat);

  if (route === 'POST pin') {
    const problem = pinProblem(body.next);
    if (problem) throw bad(problem);
    if (body.next === body.current) throw bad('Choose a PIN that is different from the present one.');
    const ownKey = `p:${me.id}`;
    const attempt = await reserveAttempt(db, [{ key: ownKey, max: 5, windowMs: 15 * MINUTE }], now);
    if (!(await checkPin(secret, me.pin_salt, me.pin_hash, text(body.current, 'Your present PIN', 20)))) {
      throw new ApiError(400, 'wrong_pin', 'Your present PIN is not right.');
    }
    await clearAttempts(db, attempt, ownKey);
    const pin = await hashPin(secret, body.next as string);
    const row = await db.prepare('UPDATE teachers SET pin_salt = ?, pin_hash = ?, pin_version = pin_version + 1, must_change_pin = 0 WHERE id = ? RETURNING pin_version')
      .bind(pin.salt, pin.hash, me.id).first<{ pin_version: number }>();
    await startSession(me.id, row!.pin_version);
    return { ok: true };
  }

  // The admin knows a PIN they handed out, so it must be replaced before it can sign a register.
  if (me.must_change_pin) throw new ApiError(403, 'change_pin', 'Choose your own PIN first.');

  const admin = me.admin === 1;
  const needAdmin = () => { if (!admin) throw forbidden(); };
  const needDepartment = (departmentId: string) => {
    if (!admin && departmentId !== me.department_id) throw forbidden('That belongs to another department.');
  };

  switch (route) {
    case 'GET bootstrap': return bootstrap(db, me, now);
    case 'GET registers': {
      if (id && sub === 'changes') {
        const r = await getRegister(db, id);
        if (!r) throw notFound();
        needDepartment(r.department_id);
        const { results } = await db.prepare(`SELECT c.action, c.at, c.before, t.name AS teacher FROM register_changes c
          JOIN teachers t ON t.id = c.teacher_id WHERE c.register_id = ? ORDER BY c.id`).bind(id).all<{ before: string }>();
        return { changes: results.map(c => ({ ...c, before: JSON.parse(c.before) })) };
      }
      const department = idText(url.searchParams.get('department'));
      needDepartment(department);
      const batch = url.searchParams.get('batch');
      const { results } = await db.prepare(`${SELECT_REGISTER} WHERE r.deleted_at IS NULL AND r.department_id = ?1
        AND (?2 IS NULL OR r.batch_id = ?2) AND r.date BETWEEN ?3 AND ?4 ORDER BY r.date, r.time`)
        .bind(department, batch, dateText(url.searchParams.get('from'), 'From'), dateText(url.searchParams.get('to'), 'To')).all<RegisterRow>();
      return { registers: results.map(publicRegister) };
    }
    case 'PUT registers': return saveRegister(db, me, idText(id), body, now);
    case 'DELETE registers': {
      const r = await getRegister(db, idText(id));
      if (!r) throw notFound();
      if (r.deleted_at) return { ok: true };
      needOwnRegister(me, r);
      if (!(await changeRegister(db, me, r, Number(body.version), now, 'delete',
        db.prepare('UPDATE registers SET deleted_at = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ?').bind(now, now, r.id, Number(body.version))))) {
        throw conflict(await getRegister(db, r.id));
      }
      return { ok: true };
    }

    case 'PUT groups': {
      const existing = await db.prepare('SELECT department_id, batch_id FROM clinical_groups WHERE id = ?').bind(idText(id)).first<{ department_id: string; batch_id: string }>();
      const department = existing?.department_id ?? idText(body.department_id);
      const batch = existing?.batch_id ?? idText(body.batch_id);
      needDepartment(department);
      const members = await knownStudents(db, batch, idList(body.members));
      await needRow(db, 'departments', department);
      await db.prepare(`INSERT INTO clinical_groups (id, department_id, batch_id, name, members, active) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, members = excluded.members, active = excluded.active`)
        .bind(id, department, batch, text(body.name, 'The group name', 40), JSON.stringify(members), flag(body.active ?? true)).run();
      return { ok: true };
    }
    case 'PUT postings':
    case 'DELETE postings': {
      const departmentOf = (groupId: string) => db.prepare('SELECT department_id FROM clinical_groups WHERE id = ?').bind(groupId).first<string>('department_id');
      const old = await db.prepare('SELECT group_id FROM postings WHERE id = ?').bind(idText(id)).first<string>('group_id');
      if (old) needDepartment((await departmentOf(old))!);
      if (method === 'DELETE') {
        await db.prepare('DELETE FROM postings WHERE id = ?').bind(id).run();
        return { ok: true };
      }
      const groupId = idText(body.group_id);
      const department = await departmentOf(groupId);
      if (!department) throw notFound();
      needDepartment(department);
      const from = dateText(body.from_date, 'The first day');
      const to = dateText(body.to_date, 'The last day');
      if (to < from) throw bad('The last day is before the first day.');
      await db.prepare(`INSERT INTO postings (id, group_id, from_date, to_date) VALUES (?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET group_id = excluded.group_id, from_date = excluded.from_date, to_date = excluded.to_date`).bind(id, groupId, from, to).run();
      return { ok: true };
    }

    // ---- admin only

    case 'PUT departments':
    case 'PUT batches':
      needAdmin();
      if (resource === 'departments' && !flag(body.active ?? true)
        && await db.prepare('SELECT 1 FROM teachers WHERE department_id = ? AND active = 1 LIMIT 1').bind(idText(id)).first()) {
        throw bad('Teachers still belong to that department. Move or remove them first.');
      }
      await db.prepare(`INSERT INTO ${resource === 'batches' ? 'batches' : 'departments'} (id, name, active) VALUES (?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, active = excluded.active`)
        .bind(idText(id), text(body.name, 'The name', 80), flag(body.active ?? true)).run();
      return { ok: true };

    case 'PUT students': return saveStudents(db, admin, idText(id), body);
    case 'DELETE students': needAdmin(); return removeStudents(db, idText(id), idList(body.ids));
    case 'DELETE batches': needAdmin(); return removeBatch(db, idText(id));
    case 'GET batches': { // what deleting would do, so the page can say it before asking
      needAdmin();
      const [registers, used] = await db.batch<{ n: number }>([
        db.prepare('SELECT COUNT(*) AS n FROM registers WHERE batch_id = ?').bind(idText(id)),
        db.prepare(`SELECT id AS n FROM students WHERE batch_id = ?1 AND id IN (${USED_STUDENTS})`).bind(id),
      ]);
      return { registers: registers.results[0].n, used: used.results.map(r => r.n) };
    }

    case 'PUT teachers': {
      needAdmin();
      const name = text(body.name, 'The name', 80);
      const department = idText(body.department_id);
      const active = flag(body.active ?? true);
      await needRow(db, 'departments', department);
      if (id === me.id && (!active || !body.admin)) throw bad('You cannot remove yourself or your own admin rights.');
      const clash = await db.prepare('SELECT 1 FROM teachers WHERE name_key = ? AND id <> ?').bind(nameKey(name), idText(id)).first();
      if (clash) throw bad('Another teacher already has that name. Add an initial to tell them apart.');
      const exists = await db.prepare('SELECT 1 FROM teachers WHERE id = ?').bind(id).first();
      const changes: D1PreparedStatement[] = [];
      let pin: { salt: string; hash: string } | null = null;
      if (body.pin || !exists) {
        const problem = pinProblem(body.pin);
        if (problem) throw bad(problem);
        pin = await hashPin(secret, body.pin as string);
      }
      if (!exists) {
        changes.push(db.prepare('INSERT INTO teachers (id, name, name_key, department_id, admin, active, pin_salt, pin_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(id, name, nameKey(name), department, flag(body.admin), active, pin!.salt, pin!.hash));
      } else {
        changes.push(db.prepare('UPDATE teachers SET name = ?, name_key = ?, department_id = ?, admin = ?, active = ? WHERE id = ?')
          .bind(name, nameKey(name), department, flag(body.admin), active, id));
        if (pin) {
          if (id === me.id) throw bad('Change your own PIN with "Change my PIN".');
          changes.push(db.prepare('UPDATE teachers SET pin_salt = ?, pin_hash = ?, pin_version = pin_version + 1, must_change_pin = 1 WHERE id = ?').bind(pin.salt, pin.hash, id));
        }
      }
      await db.batch(changes);
      return { ok: true };
    }

    case 'PUT settings': {
      needAdmin();
      const n = body.low_percent;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 100) throw bad('The percentage must be a whole number from 0 to 100.');
      await db.prepare("INSERT INTO settings (key, value) VALUES ('low_percent', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(String(n)).run();
      return { ok: true };
    }
  }
  throw notFound();
}

// -------------------------------------------------------------- bootstrap

async function bootstrap(db: D1Database, me: Teacher, now: number) {
  const since = new Date(now - RECENT_DAYS * DAY).toISOString().slice(0, 10);
  const scope = me.admin ? null : me.department_id; // null = every department
  const [settings, departments, batches, students, groups, postings, teachers, registers] = await db.batch<any>([
    db.prepare('SELECT key, value FROM settings'),
    db.prepare('SELECT id, name, active FROM departments ORDER BY name'),
    db.prepare('SELECT id, name, active FROM batches ORDER BY name'),
    db.prepare('SELECT id, batch_id, roll, odd, name, active FROM students'),
    db.prepare('SELECT * FROM clinical_groups WHERE ?1 IS NULL OR department_id = ?1 ORDER BY name').bind(scope),
    db.prepare(`SELECT p.* FROM postings p JOIN clinical_groups g ON g.id = p.group_id
      WHERE ?1 IS NULL OR g.department_id = ?1 ORDER BY p.from_date DESC`).bind(scope),
    db.prepare('SELECT id, name, department_id, admin, active, must_change_pin FROM teachers WHERE ?1 IS NULL OR id = ?2 ORDER BY name').bind(scope, me.id),
    db.prepare(`${SELECT_REGISTER} WHERE r.deleted_at IS NULL AND r.date >= ?1 AND (?2 IS NULL OR r.department_id = ?2) ORDER BY r.date, r.time`).bind(since, scope),
  ]);
  return {
    me: { id: me.id, name: me.name, department_id: me.department_id, admin: me.admin === 1 },
    low_percent: Number(settings.results.find((s: any) => s.key === 'low_percent')?.value ?? 75),
    departments: departments.results,
    batches: batches.results,
    students: students.results,
    groups: groups.results.map((g: any) => ({ ...g, members: JSON.parse(g.members) })),
    postings: postings.results,
    teachers: teachers.results,
    registers: registers.results.map(publicRegister),
  };
}

// --------------------------------------------------------------- students

/** Add students, or change name/active of the ones whose roll number already exists. */
async function saveStudents(db: D1Database, admin: boolean, batchId: string, body: Body) {
  if (!admin) throw forbidden();
  if (!Array.isArray(body.students) || !body.students.length || body.students.length > 500) throw bad('Send 1 to 500 students at a time.');
  const seen = new Set<string>();
  const rows = body.students.map((s: any) => {
    const roll = text(s?.roll, 'A roll number', 15).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9/.-]*$/.test(roll)) throw bad(`"${roll}" is not a valid roll number.`);
    if (seen.has(roll)) throw bad(`Roll number ${roll} appears twice.`);
    seen.add(roll);
    return { roll, odd: flag(s.odd), name: s.name === undefined ? null : text(s.name, 'A name', 80, false), active: s.active === undefined ? null : flag(s.active) };
  });
  await needRow(db, 'batches', batchId);
  // One statement for the whole class: the free plan allows only 50 queries per request.
  await db.prepare(`INSERT INTO students (batch_id, roll, odd, name, active)
    SELECT ?1, j.value ->> 'roll', j.value ->> 'odd', COALESCE(j.value ->> 'name', ''), COALESCE(j.value ->> 'active', 1) FROM json_each(?2) j WHERE true
    ON CONFLICT (batch_id, roll) DO UPDATE SET
      name = COALESCE((SELECT j.value ->> 'name' FROM json_each(?2) j WHERE j.value ->> 'roll' = excluded.roll), students.name),
      active = COALESCE((SELECT j.value ->> 'active' FROM json_each(?2) j WHERE j.value ->> 'roll' = excluded.roll), students.active)`)
    .bind(batchId, JSON.stringify(rows)).run();
  return { ok: true };
}

// Everyone who was ever on a register of batch ?1. Deleted registers count too: their history is kept.
const USED_STUDENTS = 'SELECT j.value FROM registers r, json_each(r.roster) j WHERE r.batch_id = ?1';

/** Students on any register are archived (inactive); the others are deleted for good. */
async function removeStudents(db: D1Database, batchId: string, ids: number[]) {
  const list = JSON.stringify(ids);
  const [archived, deleted] = await db.batch([
    db.prepare(`UPDATE students SET active = 0 WHERE batch_id = ?1 AND id IN (SELECT value FROM json_each(?2)) AND id IN (${USED_STUDENTS})`).bind(batchId, list),
    db.prepare(`DELETE FROM students WHERE batch_id = ?1 AND id IN (SELECT value FROM json_each(?2)) AND id NOT IN (${USED_STUDENTS})`).bind(batchId, list),
    db.prepare(`UPDATE clinical_groups SET members = (SELECT json_group_array(j.value) FROM json_each(clinical_groups.members) j WHERE j.value IN (SELECT id FROM students))
      WHERE batch_id = ?1`).bind(batchId),
  ]);
  return { archived: archived.meta.changes, deleted: deleted.meta.changes };
}

/** A batch with registers is archived; one without is deleted with its students, groups and postings. */
async function removeBatch(db: D1Database, batchId: string) {
  const unused = 'NOT EXISTS (SELECT 1 FROM registers WHERE batch_id = ?1)';
  const results = await db.batch([
    db.prepare(`DELETE FROM postings WHERE group_id IN (SELECT id FROM clinical_groups WHERE batch_id = ?1) AND ${unused}`).bind(batchId),
    db.prepare(`DELETE FROM clinical_groups WHERE batch_id = ?1 AND ${unused}`).bind(batchId),
    db.prepare(`DELETE FROM students WHERE batch_id = ?1 AND ${unused}`).bind(batchId),
    db.prepare(`DELETE FROM batches WHERE id = ?1 AND ${unused}`).bind(batchId),
    db.prepare('UPDATE batches SET active = 0 WHERE id = ?1').bind(batchId),
  ]);
  return { deleted: results[3].meta.changes > 0 };
}

async function needRow(db: D1Database, table: 'departments' | 'batches', id: string): Promise<void> {
  if (!(await db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND active = 1`).bind(id).first())) {
    throw bad(`That ${table === 'batches' ? 'batch' : 'department'} does not exist or was removed.`);
  }
}

/**
 * The ids that still exist. A phone that was offline can send a student the admin has since
 * deleted: that student is dropped, so the rest of the register is not lost with them.
 */
async function knownStudents(db: D1Database, batchId: string, ids: number[]): Promise<number[]> {
  const { results } = await db.prepare('SELECT id, batch_id FROM students WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id')
    .bind(JSON.stringify(ids)).all<{ id: number; batch_id: string }>();
  if (results.some(s => s.batch_id !== batchId)) throw bad('The list has a student who is not in that batch.');
  return results.map(s => s.id);
}

// -------------------------------------------------------------- registers

const SELECT_REGISTER = 'SELECT r.*, t.name AS teacher_name FROM registers r JOIN teachers t ON t.id = r.teacher_id';

function getRegister(db: D1Database, id: string) {
  return db.prepare(`${SELECT_REGISTER} WHERE r.id = ?`).bind(id).first<RegisterRow>();
}

function publicRegister(r: RegisterRow) {
  return { ...r, roster: JSON.parse(r.roster), absent: JSON.parse(r.absent), remarks: JSON.parse(r.remarks) };
}

function needOwnRegister(me: Teacher, r: RegisterRow): void {
  if (me.admin) return;
  if (r.department_id !== me.department_id) throw forbidden('That belongs to another department.');
  if (r.teacher_id !== me.id) throw forbidden(`Only ${r.teacher_name} or an admin can change this register.`);
}

function conflict(current: RegisterRow | null): ApiError {
  if (!current || current.deleted_at) return new ApiError(409, 'deleted', 'This register was deleted on another device.');
  return new ApiError(409, 'conflict', 'This register was changed on another device since you opened it.', { current: publicRegister(current) });
}

/** Log what the register said, then apply `update`, in one transaction. False if `version` is no longer current. */
async function changeRegister(db: D1Database, me: Teacher, r: RegisterRow, version: number, now: number, action: string, update: D1PreparedStatement): Promise<boolean> {
  const [, done] = await db.batch([
    db.prepare(`INSERT INTO register_changes (register_id, teacher_id, action, at, before)
      SELECT id, ?1, ?2, ?3, json_object('date', date, 'time', time, 'topic', topic, 'absent', json(absent), 'remarks', json(remarks))
      FROM registers WHERE id = ?4 AND version = ?5 AND deleted_at IS NULL`).bind(me.id, action, now, r.id, version),
    update,
  ]);
  return done.meta.changes > 0;
}

async function saveRegister(db: D1Database, me: Teacher, id: string, body: Body, now: number) {
  const date = dateText(body.date, 'The date');
  // The server does not know the college's time zone; 14 hours ahead covers every one.
  if (date > new Date(now + 14 * 3_600_000).toISOString().slice(0, 10)) throw bad('The date is in the future.');
  const time = text(body.time, 'The time', 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw bad('The time is not valid.');
  const topic = text(body.topic, 'The topic', 200, false);
  const absent = idList(body.absent);
  const version = Number(body.version);
  const existing = await getRegister(db, id);
  const roster = existing ? JSON.parse(existing.roster) as number[] : idList(body.roster);
  const onRoster = new Set(roster);
  if (!roster.length) throw bad('There are no students on this register.');
  if (!absent.every(s => onRoster.has(s))) throw bad('An absent student is not on this register.');
  const given = (body.remarks && typeof body.remarks === 'object' ? body.remarks : {}) as Record<string, unknown>;
  const remarks: Record<string, string> = {};
  for (const s of absent) {
    const note = text(given[s], 'A remark', 100, false);
    if (note) remarks[s] = note;
  }
  const values = { date, time, topic, absent: JSON.stringify(absent), remarks: JSON.stringify(remarks) };

  if (existing) {
    needOwnRegister(me, existing);
    if (existing.deleted_at) throw conflict(existing);
    // A phone that lost the reply sends the same thing again: that is success, not a conflict.
    const same = (Object.keys(values) as (keyof typeof values)[]).every(k => existing[k] === values[k]);
    if (same) return { register: publicRegister(existing) };
    // Version 0 is "new". If our first copy got through but the reply did not, this is an edit of it.
    const base = version === 0 && existing.teacher_id === me.id ? 1 : version;
    const ok = await changeRegister(db, me, existing, base, now, 'update',
      db.prepare(`UPDATE registers SET date = ?, time = ?, topic = ?, absent = ?, remarks = ?, updated_at = ?, version = version + 1
        WHERE id = ? AND version = ? AND deleted_at IS NULL`).bind(date, time, topic, values.absent, values.remarks, now, id, base));
    const current = await getRegister(db, id);
    if (!ok) throw conflict(current);
    return { register: publicRegister(current!) };
  }

  if (version !== 0) throw conflict(null);
  const department = idText(body.department_id);
  if (!me.admin && department !== me.department_id) throw forbidden('That belongs to another department.');
  const batch = idText(body.batch_id);
  const kind = body.kind;
  if (kind !== 'theory' && kind !== 'clinical') throw bad('Choose theory or clinical.');
  await needRow(db, 'departments', department);
  const known = await knownStudents(db, batch, roster);
  if (!known.length) throw bad('The students on this register were deleted by your admin.');
  const still = new Set(known);
  for (const s of absent) if (!still.has(s)) delete remarks[s];
  values.absent = JSON.stringify(absent.filter(s => still.has(s)));
  values.remarks = JSON.stringify(remarks);
  let groupId: string | null = null;
  let groupName = '';
  if (kind === 'clinical' && body.group_id) {
    const g = await db.prepare('SELECT id, name FROM clinical_groups WHERE id = ? AND department_id = ? AND batch_id = ?')
      .bind(idText(body.group_id), department, batch).first<{ id: string; name: string }>();
    if (!g) throw bad('That group does not belong to this department and batch.');
    groupId = g.id;
    groupName = g.name;
  }
  // The duplicate check is part of the INSERT, so two teachers saving at once cannot both pass it.
  const inserted = await db.prepare(`INSERT INTO registers
      (id, department_id, batch_id, kind, group_id, group_name, date, time, topic, teacher_id, roster, absent, remarks, created_at, updated_at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14
    WHERE ?15 = 1 OR NOT EXISTS (SELECT 1 FROM registers WHERE department_id = ?2 AND batch_id = ?3 AND kind = ?4 AND group_id IS ?5 AND date = ?7 AND deleted_at IS NULL)
    ON CONFLICT (id) DO NOTHING`)
    .bind(id, department, batch, kind, groupId, groupName, date, time, topic, me.id, JSON.stringify(known), values.absent, values.remarks, now, flag(body.allow_duplicate)).run();
  const current = await getRegister(db, id);
  if (!inserted.meta.changes && !current) {
    const other = await db.prepare(`${SELECT_REGISTER} WHERE r.department_id = ? AND r.batch_id = ? AND r.kind = ? AND r.group_id IS ? AND r.date = ? AND r.deleted_at IS NULL LIMIT 1`)
      .bind(department, batch, kind, groupId, date).first<RegisterRow>();
    throw new ApiError(409, 'duplicate', other
      ? `${other.teacher_name} already took this class's attendance that day, at ${other.time}.`
      : 'This class was already marked that day.');
  }
  return { register: publicRegister(current!) };
}
