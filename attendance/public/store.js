// What this device remembers, and the queue of registers waiting for internet.
//
//   att.data            last copy of the server's data for the signed-in teacher
//   att.queue.<teacher> registers saved here but not yet accepted by the server
//   att.draft.<teacher> the register being marked, so a closed app loses nothing

import { sortSyllabus } from './logic.js';

const get = key => { try { return JSON.parse(localStorage.getItem(`att.${key}`)); } catch { return null; } };
const set = (key, value) => (value === null ? localStorage.removeItem(`att.${key}`) : localStorage.setItem(`att.${key}`, JSON.stringify(value)));

export class ApiFailure extends Error {
  constructor(status, body) {
    super(body.message || 'Something went wrong.');
    this.status = status; // 0 = no internet
    this.code = body.error || '';
    this.body = body;
  }
}

export async function api(method, path, body) {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ApiFailure(0, { error: 'offline', message: 'No internet connection.' });
  }
  // A college Wi-Fi sign-in page can answer in our place with HTML: treat that as offline.
  const data = await response.json().catch(() => null);
  if (!data) throw new ApiFailure(0, { error: 'offline', message: 'The attendance server cannot be reached.' });
  if (!response.ok) throw new ApiFailure(response.status, data);
  return data;
}

const complete = d => d && { rosters: [], subjects: [], ...d, syllabus: sortSyllabus(d.syllabus ?? []) };

export const store = {
  data: complete(get('data')), // a copy saved by an older version may lack the newer lists
  /** Registers from before the recent list, opened from the Registers screen. In memory only. */
  older: new Map(),
  get me() { return this.data?.me ?? null; },

  setData(data) { this.data = complete(data); set('data', data); },
  async refresh() { this.setData(await api('GET', 'bootstrap')); },
  /** Forget the class lists. Unsent registers stay, for when the same teacher signs in again. */
  forget() { this.data = null; set('data', null); this.older.clear(); },

  get draft() { return this.me && get(`draft.${this.me.id}`); },
  set draft(d) { set(`draft.${this.me.id}`, d); },

  get queue() { return (this.me && get(`queue.${this.me.id}`)) || []; },
  setQueue(items) { set(`queue.${this.me.id}`, items.length ? items : null); },

  /** Save on this device first. `register.version` is the server version it was based on (0 = new). */
  enqueue(register) {
    const items = this.queue.filter(i => i.register.id !== register.id);
    items.push({ register, stamp: crypto.randomUUID(), problem: null });
    this.setQueue(items);
  },
  drop(id) { this.setQueue(this.queue.filter(i => i.register.id !== id)); },

  /** Registers to show: the server's copy with anything unsent laid over it. */
  registers() {
    const map = new Map((this.data?.registers ?? []).map(r => [r.id, r]));
    for (const i of this.queue) map.set(i.register.id, { ...map.get(i.register.id), ...i.register, waiting: true, problem: i.problem });
    return [...map.values()].sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  },

  accept(register) {
    if (this.older.has(register.id)) this.older.set(register.id, register);
    const rest = this.data.registers.filter(r => r.id !== register.id);
    this.setData({ ...this.data, registers: [...rest, register] });
  },

  sending: null,
  /** Send everything waiting. Items the server refuses keep a `problem` for the teacher to settle. */
  flush() {
    this.sending ??= this.sendAll().finally(() => { this.sending = null; });
    return this.sending;
  },
  async sendAll() {
    const teacher = this.me?.id;
    for (const { register: { id } } of this.queue) {
      const item = this.queue.find(i => i.register.id === id);
      if (!item || item.problem) continue;
      let accepted = null;
      let problem = null;
      try {
        accepted = (await api('PUT', `registers/${id}`, item.register)).register;
      } catch (e) {
        // Offline, signed out, or the server is struggling: keep it and try again later.
        if (e.status === 0 || e.status === 401 || e.status === 429 || e.status >= 500 || e.code === 'change_pin' || !e.status) throw e;
        problem = { code: e.code, message: e.message, version: e.body.current?.version };
      }
      if (this.me?.id !== teacher) return;
      if (accepted) this.accept(accepted);
      // The teacher may have edited it while it was being sent: then keep the newer copy.
      this.setQueue(this.queue.flatMap(i => {
        if (i.register.id !== id) return [i];
        if (i.stamp === item.stamp) return accepted ? [] : [{ ...i, problem }];
        return [{ ...i, register: { ...i.register, version: accepted?.version ?? i.register.version } }];
      }));
    }
  },
};
