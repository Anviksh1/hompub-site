-- Additive, like every migration. clinical_groups and postings are no longer used.

-- A weekly clinical roster for a batch, in force from from_date until the next one starts.
-- groups is JSON: [{id, name, members: [student ids], days: {"1": department id, … "6": …}}],
-- 1 = Monday. A copied roster keeps its group ids, so a group is the same group across rosters.
CREATE TABLE rosters (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES batches(id),
  from_date TEXT NOT NULL,
  time TEXT NOT NULL,
  groups TEXT NOT NULL,
  UNIQUE (batch_id, from_date)
);

-- Theory subjects taught by several departments. A department's own subject needs no row.
CREATE TABLE subjects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

-- owner is 'd:<department id>' or 's:<subject id>'. AUTOINCREMENT keeps the order they were listed in.
CREATE TABLE syllabus_topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  section TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (owner, section, title)
);

-- A data entry operator: enters clinical attendance for the teachers of one department.
ALTER TABLE teachers ADD COLUMN deo INTEGER NOT NULL DEFAULT 0;

-- entered_by is the operator, when it was not the teacher. syllabus is a JSON array of topic ids.
ALTER TABLE registers ADD COLUMN entered_by TEXT REFERENCES teachers(id);
ALTER TABLE registers ADD COLUMN subject_id TEXT REFERENCES subjects(id);
ALTER TABLE registers ADD COLUMN subject_name TEXT NOT NULL DEFAULT '';
ALTER TABLE registers ADD COLUMN syllabus TEXT NOT NULL DEFAULT '[]';
