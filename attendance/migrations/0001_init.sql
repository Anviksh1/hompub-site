-- Additive only: later migrations may add tables or columns, never drop or rename,
-- so the previous Worker version keeps working after a rollback.
-- Dates are 'YYYY-MM-DD' and times 'HH:MM' as the teacher entered them; *_at are ms since 1970.

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO settings (key, value) VALUES ('low_percent', '75');

CREATE TABLE departments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

-- pin_version goes up when the PIN changes, which signs out every device of that teacher.
CREATE TABLE teachers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  department_id TEXT NOT NULL REFERENCES departments(id),
  admin INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  pin_salt TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  pin_version INTEGER NOT NULL DEFAULT 1,
  must_change_pin INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE batches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

-- Students are never deleted, only made inactive, so old registers stay readable.
CREATE TABLE students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL REFERENCES batches(id),
  roll TEXT NOT NULL,
  odd INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (batch_id, roll)
);

-- A department's own clinical groups. members is a JSON array of student ids.
CREATE TABLE clinical_groups (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL REFERENCES departments(id),
  batch_id TEXT NOT NULL REFERENCES batches(id),
  name TEXT NOT NULL,
  members TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE postings (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES clinical_groups(id),
  from_date TEXT NOT NULL,
  to_date TEXT NOT NULL
);

-- One row per class held. roster and absent are JSON arrays of student ids: roster is
-- who was on the list that day, so later changes to a batch or group never alter it.
CREATE TABLE registers (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL REFERENCES departments(id),
  batch_id TEXT NOT NULL REFERENCES batches(id),
  kind TEXT NOT NULL CHECK (kind IN ('theory', 'clinical')),
  group_id TEXT,
  group_name TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  topic TEXT NOT NULL DEFAULT '',
  teacher_id TEXT NOT NULL REFERENCES teachers(id),
  roster TEXT NOT NULL,
  absent TEXT NOT NULL,
  remarks TEXT NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX registers_by_class ON registers (department_id, batch_id, date);

-- Who changed a register and what it said before. Written in the same transaction.
CREATE TABLE register_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  register_id TEXT NOT NULL REFERENCES registers(id),
  teacher_id TEXT NOT NULL REFERENCES teachers(id),
  action TEXT NOT NULL,
  at INTEGER NOT NULL,
  before TEXT NOT NULL
);
CREATE INDEX register_changes_by_register ON register_changes (register_id);

-- Recent sign-in attempts, kept a day at most. Keys are keyed hashes, not names or addresses.
CREATE TABLE sign_in_attempts (
  key TEXT NOT NULL,
  at INTEGER NOT NULL,
  attempt TEXT NOT NULL
);
CREATE INDEX sign_in_attempts_by_key ON sign_in_attempts (key, at);
