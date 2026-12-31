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
   students and `O1-O8` for the odd batch; then `2023-24` with `1-96`.
6. **More → Departments** and **More → Teachers**: add your colleagues, each with
   a first PIN. They must choose their own at first sign-in.
7. Each department adds its own groups and dates under **Postings**.
8. On each phone, open the address and choose **Add to Home Screen**.

## Who can do what

| | Teacher | Admin |
|---|---|---|
| See registers and reports | own department | all |
| Take attendance | own department | all |
| Change or delete a register | only their own | all |
| Groups and postings | own department | all |
| Batches, students, teachers, departments, low-attendance % | no | yes |

Deleting a student or batch removes it for good only if no attendance was ever
taken for it. Otherwise it moves to the archive, where it can be restored, its old
marks stay, and archived batches can still be exported under Reports. Adding an
archived roll number again restores it.

Every change to a register is kept with the teacher, the time and what it said before.

## How counting works

- Only Present and Absent exist. Leave is Absent, with an optional remark.
- A register remembers who was on the list that day, so changing a group or
  removing a student never alters an old percentage.
- A student is counted only for classes they were listed for: a clinical class of
  Group A does not count against Group B.
- Percentages are per department, with theory and clinical separate.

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
