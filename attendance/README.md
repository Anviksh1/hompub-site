# HomPub Attendance

Theory and clinical attendance for a college. Several departments share it; each
teacher signs in with their name and a personal PIN, taps the absent roll numbers
and saves. It works on a phone, and marking keeps working without internet.

**This repository is public. Never put student or teacher names in it**, not in
test data, screenshots or issues. Real names belong only in the app.

## Going live

You need the Cloudflare account and the GitHub `production` environment already
used for HomPub Quiz.

1. Merge the code to `main`.
2. GitHub → **Actions → Deploy attendance (production) → Run workflow**, and
   approve it. The first run creates the database. The app's address
   (`https://hompub-attendance.<yourname>.workers.dev`) is in the run summary.
3. Cloudflare → **Workers & Pages → hompub-attendance → Settings → Variables and
   Secrets → Add**: type *Secret*, name `SETUP_CODE`, value at least 12 characters
   of your own choosing. Keep it somewhere safe: it is also how you get back in if
   you forget your PIN.
4. Open the address. Enter the setup code, your name, department and PIN. You are
   the admin.
5. **More → Batches and students**: add `2022-23`, type `1-77` for the regular
   students and `O1-O9` for the odd batch; then `2023-24` with `1-96`.
6. **More → Departments** and **More → Teachers and operators**: add your colleagues, each with
   a first PIN. They must choose their own at first sign-in.
7. **Roster**: for each batch, enter the clinical batches (`71-77, O1-O9` is a valid
   list) and who goes where from Monday to Saturday. For a new roster, use
   **Copy to a new roster** and give its start date. Or use **Upload from Excel**: download the
   blank file, have it filled (its second sheet says how), upload it and compare the
   table with the printed roster before saving.
8. **More → Syllabus topics** (optional): upload an Excel file. One sheet lists the
   points: Topic No, Topic, Point No, Point, Paper, Term. To count hours, a second
   sheet lists the sessions: Topic No, Topic, Type (LH, NLHT or NLHP), Session No,
   Session title, Points (`1A, 1B`), Hours, Paper, Term. Uploading a corrected file
   updates what is there.
   **More → Shared subjects** (optional): theory subjects that several departments
   teach, such as Research Methodology.
9. On each phone, open the address and choose **Add to Home Screen**.

## Who can do what

| | Operator | Teacher | Admin |
|---|---|---|---|
| See registers and reports | own department | own department and shared subjects | all |
| Take attendance | clinical, in the name of a teacher of their department | own department | all |
| Change a register | their own entries, for 24 hours | their own, and those entered for them | all |
| Delete a register | no | the same | all |
| See the roster | yes | yes | yes |
| Change rosters, syllabus, batches, students, accounts, departments, low-attendance % | no | no | yes |

Deleting a student or batch removes it for good only if no attendance was ever
taken for it. Otherwise it moves to the archive, where it can be restored, its old
marks stay, and archived batches can still be exported under Reports. Adding an
archived roll number again restores it.

A roll number can be changed (**Edit** beside a student, or **Change roll numbers**
for several). The student keeps their attendance and clinical batch, and old registers
show the new number.

Every change to a register is kept with who made it, the time and what it said before.

## How counting works

- Only Present and Absent exist. Leave is Absent, with an optional remark.
- A register remembers who was on the list that day, so changing the roster or
  removing a student never alters an old percentage.
- A student is counted only for classes they were listed for: a clinical class of
  Group A does not count against Group B.
- Percentages are per department, with theory and clinical separate. Theory of a
  shared subject is counted under that subject, across departments.
- Syllabus hours: each class that names a session counts 1 hour of it (a practical,
  NLHP, 2 hours), up to the hours allotted. A practical is complete for the batch only
  when every clinical batch on the roster has had it.
- Two theory classes of a subject for one batch on one day are treated as the same
  class only if they start less than an hour apart.

## Without internet

After one sign-in, the app opens and marks attendance offline. A saved register
waits on that phone and uploads when the app is next open with internet. If a
colleague already marked the same class, it asks instead of overwriting. Reports
need the internet. Clearing the browser's data deletes registers still waiting.

## Developing

```
cd attendance
npm install
cp .dev.vars.example .dev.vars
npm run dev          # http://localhost:8787, setup code "local setup code"
npm run check        # types, unit tests, and the API against a local Worker
```

| | |
|---|---|
| `src/api.ts` | the API and every permission rule |
| `src/auth.ts` | PINs, cookies, setup code |
| `migrations/` | database tables; only ever add |
| `public/app.js` | screens |
| `public/store.js` | offline copy and upload queue |
| `public/logic.js` | roll numbers, percentages, WhatsApp text |
| `public/reports.js`, `xlsx.js` | Excel and PDF |

## Security and data

- PINs are stored as HMACs keyed by `SESSION_KEY`, which is not in the database.
  Replacing `SESSION_KEY` invalidates every PIN: reset yours with the setup code,
  then give each teacher a new one.
- Five wrong PINs from one network lock that name there for 15 minutes; 50 in a
  day lock it everywhere until the next day. People already signed in are unaffected.
- A signed-in phone holds a copy of the class lists until sign-out. If a phone is
  lost, reset that teacher's PIN; it loses access the next time it goes online.
- Cloudflare's free plan keeps 7 days of database history for recovery. Download
  the Excel register every month as your own long-term copy.
