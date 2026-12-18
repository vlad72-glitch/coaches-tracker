# Coaches Tracker — turning on sync

The tracker now keeps its data in Supabase instead of only in one browser, so
your phone and your laptop show the same thing.

It shares the project that already runs the Win and Swim Trainings app
(`wueuvwutbeqtyuhmhglh`). The tracker's tables are all named `ct_something` and
the Trainings ones are `tr_something`, so nothing can collide.

**Why the extra care about access:** that project has login accounts for your
coaches, because the Trainings app needs them. Pay rates and payouts must not be
visible to them. So the rules are not "anyone signed in can read this", they are
"only user ids listed in `ct_owners` can read this", and only you go in there.

---

## 1. Create the tables

1. Open the project: https://supabase.com/dashboard/project/wueuvwutbeqtyuhmhglh
2. **SQL Editor** in the sidebar.
3. Open `supabase-schema.sql` from this folder, copy all of it, paste, **Run**.
4. You should see `Success. No rows returned`.

Safe to run again any time. It never overwrites your data.

## 2. Put yourself on the owners list

You almost certainly already have a login in this project from the Trainings
app. Run this in the SQL Editor with your own email:

```sql
insert into public.ct_owners (user_id)
select id from auth.users where email = 'you@example.com'
on conflict (user_id) do nothing;

-- check it
select u.email, o.added_at
from public.ct_owners o join auth.users u on u.id = o.user_id;
```

If you have no login yet: **Authentication** → **Users** → **Add user** →
**Create new user**, tick **Auto Confirm User**, then run the SQL above.

Only add yourself. Anyone on this list can see every rate and payout.

## 3. Check the lock actually holds

Worth doing once, because getting this wrong is the whole risk. In the SQL
Editor:

```sql
select tablename,
       (select relrowsecurity from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relname = tablename) as rls_on
from pg_tables where schemaname = 'public' and tablename like 'ct_%';
```

Both `ct_owners` and `ct_state` must show `rls_on = true`.

## 4. Upload the app

Upload these to https://github.com/vlad72-glitch/coaches-tracker (Add file →
Upload files):

- `index.html`
- `config.js`  ← new
- `sw.js`
- `supabase-schema.sql`
- `SETUP.md`

Give it about a minute, then open https://vlad72-glitch.github.io/coaches-tracker/

## 5. First sign-in on your phone

Your phone still has months of data saved locally. The first time you sign in,
if the online copy is empty, the app asks whether to upload what is on the
device. **Say yes on the phone first**, before signing in anywhere else. That
way your real history becomes the starting point instead of being replaced by an
empty document.

After that, sign in on the laptop and it will pull the same data down.

---

## Things worth knowing

**The project pauses.** Supabase pauses free projects after about a week of no
use. That is exactly what had happened when this was set up: the Trainings app
was down too. If you only open the tracker at month end, expect to hit the
dashboard and press **Restore** first. If that gets annoying, moving the tracker
to a project you touch more often is the fix.

**Offline.** If the network or the project is down, the app falls back to the
last copy saved in that browser and the pill in the toolbar reads `offline`.
Edits made then are kept locally and are NOT pushed later, so avoid editing
while it says `offline`.

**Two devices at once.** Writes carry the timestamp of the version they were
based on. If the other device saved first, your write is refused, the newer
version is loaded, and you are told to redo the last edit. Nothing is silently
overwritten, but the losing edit does have to be redone.

**The publishable key in `config.js` is meant to be public.** The protection is
sign-ups being off plus the `ct_owners` gate. Never put the secret key
(`sb_secret_...`) in any file in this folder.

---

## Lessons follow Eversports (since build v6, 17 Dec 2026)

Regular lessons no longer come from weekly slots. Each coach is linked to their
Eversports coach (Menu › Coaches & rates), and their lessons are exactly the
classes Eversports lists for them: same dates, same times. Cancelling is
manual (Vlad, 18 Dec 2026): a class cancelled on Eversports still counts as
taught, flagged "cancelled on Eversports, check", until you tap Cancelled (or
Taught to keep it paid and clear the flag).
Two classes a coach teaches at the same time (Saturday 17:00 Beginner +
Aquaphobia) count as one lesson and one hour. Breaks (summer, Christmas) have no
lessons because Eversports has none.

**Where the timetable comes from.** Eversports has no API the app can call, and
its timetable only answers browsers on eversports.nl. So the app works from a
copy:

- `eversports.json` in this repo: the copy pulled on 17 Dec 2026 (5 Jan 2026 to
  4 Jul 2027). Built by `tools/build_eversports_json.py` from the raw pull.
- A fresher copy from the bookmark: Menu › Update from Eversports shows a button
  to drag to the bookmarks bar. Click it on the Win and Swim classes page on
  eversports.nl; it reads the timetable (3 months back, about 9 months ahead)
  and opens the tracker with it. The copy is saved in the synced document, so
  every device gets it. The newest copy that covers a whole month wins.
  Older pulls are kept (`eversportsPulls`) as long as some month still uses
  them, so a new pull never takes away a month it does not reach. A pull only
  counts up to the Sunday after the last class Eversports listed.
  (Since build v7: re-drag the bookmark once, the old one lacks that last rule;
  the app applies it to old pulls too.)

Pull a fresh copy before paying a month, so late cancellations are in. The
main screen says "Pull Eversports again before paying" when lessons took place
after the last pull, and Mark as paid warns about those and about lessons that
have not happened yet.

**What a fresh copy may change:**

- Only lessons you never changed, in months not marked paid.
- A fresh copy never cancels a lesson; it only flags new Eversports
  cancellations.
- A lesson you changed (status or hours) keeps your change, marked "changed by
  you". "Undo my changes" in the lesson sheet undoes that.
- A note keeps a lesson from being dropped if Eversports removes it.
- Extra sessions (privates, covers) are never touched.
- **Mark as paid** freezes a month. Unlock it to let it follow Eversports again.
- Months before December 2026 were logged with the old weekly slots and show
  exactly what they showed before. They can be marked paid as they are.
  "Rebuild" on such a month switches it to Eversports, carrying over your
  cancellations, changed hours and notes; "Undo rebuild" puts it back.
- A coach not linked to an Eversports coach keeps the lessons already logged
  for them and gets no new ones. Coaches are linked by name on first load
  (full name, else a first name only one Eversports coach has).

**Backups.** Menu › Backup downloads all data as a JSON file. The first time a
document from the old weekly-slot version opens in build v7 or later, a copy of
it is kept untouched in `doc.backupBeforeEversports` (and on that device). To
put that copy back for the old app, in the Supabase SQL editor:

```sql
update ct_state set doc = doc->'backupBeforeEversports'->'doc' where id = 'singleton';
```

A document build v6 already converted (17-18 Dec 2026) has no such copy: there
only December 2026 changed, the months before it are as the old app left them.

**Checks:** `node tools/test.mjs` runs the rules against the real timetable,
including a copy of the old app's logic, to prove old months still add up to
the same totals. It must end with `All checks passed`.

**After changing any file:** bump `CACHE` in `sw.js` and the build marker at the
bottom of `index.html`.
