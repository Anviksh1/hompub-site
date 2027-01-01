-- A syllabus row is a point ('' kind) or a teaching session (LH, NLHT, NLHP) with its allotted hours.
-- code is '1A' or 'LH 1.1'. points is a JSON array of the point codes a session covers.
ALTER TABLE syllabus_topics ADD COLUMN kind TEXT NOT NULL DEFAULT '';
ALTER TABLE syllabus_topics ADD COLUMN code TEXT NOT NULL DEFAULT '';
ALTER TABLE syllabus_topics ADD COLUMN hours REAL NOT NULL DEFAULT 0;
ALTER TABLE syllabus_topics ADD COLUMN points TEXT NOT NULL DEFAULT '[]';
ALTER TABLE syllabus_topics ADD COLUMN paper TEXT NOT NULL DEFAULT '';
ALTER TABLE syllabus_topics ADD COLUMN term TEXT NOT NULL DEFAULT '';
