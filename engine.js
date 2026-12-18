// Coaches Tracker engine: the data rules, with no DOM in here at all, so the
// same file runs in the page and under node (tools/test.mjs).
//
// Where lessons come from
// -----------------------
// Regular lessons are no longer generated from weekly slots. They come from the
// Eversports class timetable: every dated class taught by a coach in this
// tracker becomes a lesson for that coach, on that date, at that time.
// Cancellations are Vlad's call, not Eversports' (Vlad, 18 Dec 2026): a class
// cancelled on Eversports still counts as taught until he cancels the lesson
// himself; the row only shows that Eversports has it cancelled.
// Two classes a coach teaches at the same time
// (Kesler's Saturday 17:00 Beginner + Aquaphobia) are ONE lesson, one hour of
// pay, because pay is per hour in the water, not per class.
//
// The timetable arrives as a snapshot (eversports.json in the repo, or a newer
// one pulled with the bookmarklet and kept in the synced doc). The app cannot
// read Eversports live: their API answers browsers on eversports.nl only.
//
// What a new snapshot may change, and what it never touches
// ---------------------------------------------------------
// - A month marked paid is frozen. Nothing in it changes.
// - Months before `evSince` (the month this version first ran) that already
//   hold lessons were logged from the old weekly slots. They are frozen too,
//   until you unlock one, which rebuilds it from Eversports.
// - In an open month, a lesson you changed by hand (status or hours) keeps your
//   change. Only lessons you never touched follow Eversports. A note alone does
//   not count as a change, but it does stop the lesson from being dropped.
// - Extra sessions are yours and never touched.
// - A coach not linked to an Eversports coach keeps the lessons already logged
//   for them, untouched, and gets no new ones (add extra sessions instead).
(function (root) {
  "use strict";

  const EV_REASON = "cancelled in Eversports";
  const REASONS = [EV_REASON, "holiday", "pool closed", "coach unavailable", "other"];
  const TOKEN = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\/(\d+))?c(\d+)(?:t(\d+))?(x?)$/;

  // ---------------------------------------------------------------- dates ----
  const pad2 = n => String(n).padStart(2, "0");
  const ymd = (y, m /* 0-based */, d) => y + "-" + pad2(m + 1) + "-" + pad2(d);
  const monthKey = (y, m) => y + "-" + pad2(m + 1);
  function parseMonthKey(key) {
    const [y, m] = key.split("-").map(Number);
    return { y, m: m - 1 };
  }
  function monthFirst(key) { return key + "-01"; }
  function monthLast(key) {
    const { y, m } = parseMonthKey(key);
    return ymd(y, m, new Date(y, m + 1, 0).getDate());
  }
  function dowOf(dateStr) {
    const [y, m, d] = dateStr.split("-").map(Number);
    return new Date(y, m - 1, d).getDay();
  }
  function todayOf(now) { return ymd(now.getFullYear(), now.getMonth(), now.getDate()); }
  function shiftKey(key, delta) {
    const { y, m } = parseMonthKey(key);
    const d = new Date(y, m + delta, 1);
    return monthKey(d.getFullYear(), d.getMonth());
  }

  function uid() {
    return (typeof crypto !== "undefined" && crypto.randomUUID)
      ? crypto.randomUUID()
      : "id-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  // ------------------------------------------------------------- snapshot ----
  // Returns a parsed snapshot, or null when the input is not a usable one. A
  // snapshot that fails to parse is ignored as a whole, never half applied.
  function parseSnapshot(raw) {
    if (!raw || typeof raw !== "object" || raw.v !== 1) return null;
    if (typeof raw.s !== "string" || !Array.isArray(raw.trainers) || !Array.isArray(raw.classes)) return null;
    if (!/^\d{4}-\d\d-\d\d$/.test(raw.from || "") || !/^\d{4}-\d\d-\d\d$/.test(raw.to || "")) return null;
    const pulled = Date.parse(raw.pulledAt);
    if (isNaN(pulled)) return null;
    const trainers = raw.trainers.map(t => ({ id: String(t[0]), name: String(t[1] || "") }));
    const classes = raw.classes.map(c => ({ id: String(c[0]), name: String(c[1] || "") }));
    const sessions = [];
    const tokens = raw.s.split(/\s+/).filter(Boolean);
    for (const tok of tokens) {
      const m = TOKEN.exec(tok);
      if (!m) return null;
      const cls = classes[+m[7]];
      if (!cls) return null;
      const tr = m[8] === undefined ? null : trainers[+m[8]];
      if (m[8] !== undefined && !tr) return null;
      sessions.push({
        date: "20" + m[1] + "-" + m[2] + "-" + m[3],
        time: m[4] + ":" + m[5],
        min: m[6] ? +m[6] : 60,
        cls: cls.id, clsName: cls.name,
        trainer: tr ? tr.id : null,
        cancelled: m[9] === "x"
      });
    }
    const breaks = (Array.isArray(raw.breaks) ? raw.breaks : [])
      .filter(b => Array.isArray(b) && b.length >= 2)
      .map(b => ({ from: String(b[0]), to: String(b[1]), title: String(b[2] || "Break") }));
    // A pull reads a fixed number of weeks, but Eversports may not list that
    // far ahead yet. Weeks after the last class (or break notice) it listed
    // are unknown, not empty, so the pull only counts up to the Sunday that
    // ends that week. A pull with nothing in it covers nothing at all.
    let lastKnown = "";
    sessions.forEach(s => { if (s.date > lastKnown) lastKnown = s.date; });
    breaks.forEach(b => { if (b.to > lastKnown) lastKnown = b.to; });
    let to = raw.to;
    if (!lastKnown) to = "";
    else {
      const end = sundayOnOrAfter(lastKnown);
      if (end < to) to = end;
    }
    return { pulledAt: raw.pulledAt, pulledMs: pulled, from: raw.from, to, readTo: raw.to,
             empty: !lastKnown, trainers, classes, sessions, breaks, raw };
  }
  function sundayOnOrAfter(dateStr) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + (7 - dt.getDay()) % 7);
    return ymd(dt.getFullYear(), dt.getMonth(), dt.getDate());
  }

  // The newest snapshot that covers the whole month, or null.
  function pickSnapshot(snaps, key) {
    const first = monthFirst(key), last = monthLast(key);
    let best = null;
    for (const s of snaps) {
      if (!s || s.empty || s.from > first || s.to < last) continue;
      if (!best || s.pulledMs > best.pulledMs) best = s;
    }
    return best;
  }

  // Months a snapshot covers from first to last day.
  function monthsCovered(s) {
    const out = [];
    if (!s || s.empty) return out;
    let key = s.from.slice(0, 7);
    if (monthFirst(key) < s.from) key = shiftKey(key, 1);
    while (monthLast(key) <= s.to) { out.push(key); key = shiftKey(key, 1); }
    return out;
  }

  // Every pull is kept as long as it is the one some month would use, so a
  // fresh pull never takes away the timetable of a month it does not reach.
  // `rawPulls` are the stored pulls (raw form, as in the doc), `others` the
  // snapshots that are always there (eversports.json). Returns the raw pulls
  // worth keeping, oldest first, without duplicates.
  function keepPulls(rawPulls, others) {
    const seen = new Set();
    const parsed = [];
    (rawPulls || []).forEach(raw => {
      const s = parseSnapshot(raw);
      if (!s || seen.has(s.pulledAt)) return;
      seen.add(s.pulledAt);
      parsed.push(s);
    });
    const all = parsed.concat((others || []).filter(Boolean));
    const used = new Set();
    all.forEach(s => monthsCovered(s).forEach(key => used.add(pickSnapshot(all, key))));
    return parsed.filter(s => used.has(s)).sort((a, b) => a.pulledMs - b.pulledMs).map(s => s.raw);
  }
  function newestSnapshot(snaps) {
    return snaps.filter(Boolean).sort((a, b) => b.pulledMs - a.pulledMs)[0] || null;
  }

  function trainerName(snaps, id) {
    for (const s of snaps) {
      if (!s) continue;
      const t = s.trainers.find(x => x.id === id);
      if (t) return t.name;
    }
    return "";
  }

  // All trainers across snapshots, newest name wins.
  function allTrainers(snaps) {
    const map = new Map();
    snaps.filter(Boolean).sort((a, b) => a.pulledMs - b.pulledMs)
      .forEach(s => s.trainers.forEach(t => { if (t.name || !map.has(t.id)) map.set(t.id, t.name); }));
    return [...map.entries()].map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function breaksIn(snap, key) {
    if (!snap) return [];
    const first = monthFirst(key), last = monthLast(key);
    return snap.breaks.filter(b => b.from <= last && b.to >= first);
  }

  // ------------------------------------------------------------- lessons ----
  function evKey(coachId, date, time) { return "ev|" + coachId + "|" + date + "|" + time; }

  // What Eversports says each coach teaches this month, one entry per coach,
  // date and start time, in date order.
  function expectedFor(snap, coaches, key) {
    const out = new Map();
    if (!snap) return out;
    const first = monthFirst(key), last = monthLast(key);
    const byTrainer = new Map();
    coaches.forEach(c => { if (c.ev) byTrainer.set(c.ev, c); });
    snap.sessions.forEach(s => {
      if (s.date < first || s.date > last || !s.trainer) return;
      const coach = byTrainer.get(s.trainer);
      if (!coach) return;
      const k = evKey(coach.id, s.date, s.time);
      let x = out.get(k);
      if (!x) {
        x = { key: k, coachId: coach.id, date: s.date, time: s.time, min: 0,
              classes: [], allCancelled: true };
        out.set(k, x);
      }
      x.min = Math.max(x.min, s.min);
      x.classes.push({ name: s.clsName, cancelled: s.cancelled });
      if (!s.cancelled) x.allCancelled = false;
    });
    out.forEach(x => {
      x.hours = Math.round(x.min / 60 * 100) / 100;
      x.cancelled = x.allCancelled;
      delete x.allCancelled;
      // running classes first, so the row names what was actually taught
      x.classes.sort((a, b) => (a.cancelled - b.cancelled) || a.name.localeCompare(b.name));
    });
    return new Map([...out.entries()].sort((a, b) =>
      a[1].date < b[1].date ? -1 : a[1].date > b[1].date ? 1 : a[1].time < b[1].time ? -1 : 1));
  }

  function evInfo(x) {
    return { classes: x.classes.map(c => ({ name: c.name, cancelled: !!c.cancelled })),
             cancelled: !!x.cancelled, hours: x.hours, time: x.time };
  }
  // What an untouched lesson looks like: Eversports' time and hours, taught.
  // A cancellation on Eversports does not cancel it (see the top of the file).
  function applyExpected(e, x) {
    e.time = x.time;
    e.hours = x.hours;
    e.done = true;
    e.cancelReason = null;
  }
  // Cancelled on Eversports, still counted as taught, and not looked at yet.
  function needsCheck(e) {
    return e.type === "regular" && e.src === "ev" && !!e.ev && !e.ev.gone && !!e.ev.cancelled && e.done && !e.kept;
  }
  function newEvRow(x) {
    const e = { id: uid(), date: x.date, coachId: x.coachId, type: "regular", src: "ev",
                key: x.key, time: x.time, hours: x.hours, done: true, cancelReason: null,
                note: "", edited: false, ev: evInfo(x) };
    applyExpected(e, x);
    return e;
  }

  // A lesson made by the old weekly-slot version, never changed by hand.
  function legacyUntouched(e, coach) {
    const sl = coach && Array.isArray(coach.slots) ? coach.slots.find(s => s.id === e.slotId) : null;
    return e.done === true && !e.cancelReason && !e.note && (!sl || e.hours === sl.hours);
  }
  function legacySlotHours(e, coach) {
    const sl = coach && Array.isArray(coach.slots) ? coach.slots.find(s => s.id === e.slotId) : null;
    return sl ? sl.hours : null;
  }

  // The coach shape changed twice in the old version: a single `weekday`, then
  // a `weekdays` array, then a `slots` list. Same upgrade the old app did, so
  // the slot ids and hours of past lessons still resolve.
  function cleanDays(arr) {
    if (!Array.isArray(arr)) return [];
    return [...new Set(arr.filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  }
  function normalizeCoachSlots(c) {
    if (!Array.isArray(c.slots)) {
      const days = Array.isArray(c.weekdays) ? c.weekdays
                 : (typeof c.weekday === "number" ? [c.weekday] : []);
      c.slots = [{ id: uid(), weekdays: cleanDays(days), start: c.start || "18:00",
                   end: c.end || "19:00",
                   hours: Number(c.durationHours) > 0 ? Number(c.durationHours) : 1 }];
    }
    c.slots.forEach(sl => {
      if (!sl.id) sl.id = uid();
      sl.weekdays = cleanDays(sl.weekdays);
      sl.start = sl.start || "18:00";
      sl.end = sl.end || "19:00";
      sl.hours = Number(sl.hours) > 0 ? Number(sl.hours) : 1;
    });
    c.slots.sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
    delete c.weekday; delete c.weekdays;
    delete c.start; delete c.end; delete c.durationHours;
    return c;
  }

  // What the old version did on every view of a month: add a lesson for each
  // weekly slot date that has none. Used only for months before evSince, so
  // they keep showing exactly the lessons and totals they showed before.
  function legacyEnsure(data, key) {
    const mo = data.months[key];
    const { y, m } = parseMonthKey(key);
    const days = new Date(y, m + 1, 0).getDate();
    data.coaches.forEach(c => {
      (c.slots || []).forEach(sl => {
        for (let d = 1; d <= days; d++) {
          if (!sl.weekdays.includes(new Date(y, m, d).getDay())) continue;
          const date = ymd(y, m, d);
          if (mo.entries.some(e => e.type === "regular" && e.coachId === c.id && e.slotId === sl.id && e.date === date)) continue;
          mo.entries.push({ id: uid(), date, coachId: c.id, slotId: sl.id, type: "regular",
                            time: sl.start, hours: sl.hours, done: true, cancelReason: null, note: "" });
        }
      });
    });
  }

  // ---------------------------------------------------------------- locks ----
  // "paid": you marked the month paid. "legacy": a month before this version,
  // shown exactly as the old weekly slots made it until you rebuild it.
  function beforeSwitch(data, key) {
    const mo = data.months[key];
    return !!(data.evSince && key < data.evSince && !(mo && mo.unlocked));
  }
  function lockOf(data, key) {
    const mo = data.months[key];
    if (mo && mo.paid) return "paid";
    if (beforeSwitch(data, key)) return "legacy";
    return null;
  }

  // Lessons the pull could not know about yet: they started after it was
  // taken and before `now`, so a cancellation may be missing. Also the lessons
  // still ahead, which count as taught if the month is paid now.
  function lessonStart(e) {
    const [y, m, d] = e.date.split("-").map(Number);
    const [hh, mm] = String(e.time || "00:00").split(":").map(Number);
    return new Date(y, m - 1, d, hh || 0, mm || 0).getTime();
  }
  function freshness(data, key, snap, now) {
    const mo = data.months[key];
    const t = now.getTime();
    let unchecked = 0, ahead = 0;
    (mo ? mo.entries : []).forEach(e => {
      if (e.type !== "regular") return;
      const at = lessonStart(e);
      if (at > t) { if (e.done) ahead++; return; }
      if (e.src === "ev" && !e.edited && snap && at > snap.pulledMs) unchecked++;   // ones you set yourself are settled
    });
    return { unchecked, ahead };
  }

  // ------------------------------------------------------------ reconcile ----
  // Bring one month in line with Eversports, following the rules at the top.
  // Returns { lock, snap, changed }. `snap` is null when no snapshot covers the
  // whole month, and then nothing is changed either.
  function reconcileMonth(data, key, snaps) {
    if (!data.months[key]) data.months[key] = { entries: [] };
    const mo = data.months[key];
    if (!Array.isArray(mo.entries)) mo.entries = [];
    const lock = lockOf(data, key);
    const snap = pickSnapshot(snaps, key);
    if (lock === "legacy") legacyEnsure(data, key);
    if (lock || !snap) return { lock, snap, changed: false };

    const E = expectedFor(snap, data.coaches, key);
    const claimed = new Set();
    const out = [];
    let changed = false;
    const coachOf = id => data.coaches.find(c => c.id === id);

    // 1. lessons already from Eversports
    mo.entries.forEach(e => {
      if (e.type !== "regular" || e.src !== "ev") return;
      const x = E.get(e.key);
      if (x && !claimed.has(e.key)) {
        claimed.add(e.key);
        const before = JSON.stringify(e);
        e.ev = evInfo(x);
        if (!e.edited) applyExpected(e, x);
        if (JSON.stringify(e) !== before) changed = true;
        out.push(e);
      } else if (e.edited || e.note) {
        // gone from Eversports (or a duplicate) but you worked on it: keep it,
        // flagged, so you can decide
        if (!e.ev || !e.ev.gone) { e.ev = Object.assign({}, e.ev || {}, { gone: true }); changed = true; }
        out.push(e);
      } else {
        changed = true;            // untouched and no longer on Eversports: drop
      }
    });

    // 2. lessons from the old weekly slots, in a month that is open now.
    // A coach who is not linked to Eversports keeps them exactly as logged:
    // there is nothing to replace them with, and dropping them would zero
    // that coach's pay.
    const linkedCoach = id => { const c = coachOf(id); return c && c.ev ? c : null; };
    const olds = mo.entries.filter(e => e.type === "regular" && e.src !== "ev" && linkedCoach(e.coachId));
    // pair each old lesson with an Eversports class of the same coach and day:
    // every exact start time first, then the nearest time for the rest, so an
    // earlier row cannot take the class a later row matches exactly
    const minutes = t => { const [h, m] = String(t || "").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
    const pairOf = new Map();
    const free = e => [...E.values()].filter(x => !claimed.has(x.key) && x.coachId === e.coachId && x.date === e.date);
    olds.forEach(e => {
      const x = free(e).find(x => x.time === e.time);
      if (x) { claimed.add(x.key); pairOf.set(e, x); }
    });
    olds.forEach(e => {
      if (pairOf.has(e)) return;
      const pool = free(e).sort((a, b) => Math.abs(minutes(a.time) - minutes(e.time)) - Math.abs(minutes(b.time) - minutes(e.time)));
      if (pool.length) { claimed.add(pool[0].key); pairOf.set(e, pool[0]); }
    });
    mo.entries.forEach(e => {
      if (e.type !== "regular" || e.src === "ev") return;
      if (!linkedCoach(e.coachId)) { out.push(e); return; }
      const coach = coachOf(e.coachId);
      const untouched = legacyUntouched(e, coach);
      const match = pairOf.get(e);
      if (match) {
        changed = true;
        const row = newEvRow(match);
        if (!untouched) {
          // carry your work over: a cancellation, changed hours, a note
          if (e.note) row.note = e.note;
          if (e.done === false) { row.done = false; row.cancelReason = e.cancelReason || "other"; row.edited = true; }
          const slotH = legacySlotHours(e, coach);
          if (slotH !== null && Number(e.hours) !== slotH && e.done !== false) {
            // you set the hours of a lesson you kept as done: it was taught
            row.hours = Number(e.hours) || 0; row.done = true; row.cancelReason = null; row.edited = true;
          }
        }
        out.push(row);
      } else if (!untouched) {
        if (!e.legacy) { e.legacy = true; changed = true; }   // not on Eversports, but you worked on it
        out.push(e);
      } else {
        changed = true;            // an untouched slot lesson Eversports does not have: drop it
      }
    });

    // 3. what Eversports has that the month does not
    E.forEach(x => {
      if (claimed.has(x.key)) return;
      out.push(newEvRow(x));
      changed = true;
    });

    // 4. extra sessions, untouched
    mo.entries.forEach(e => { if (e.type !== "regular") out.push(e); });

    mo.entries = out;
    return { lock: null, snap, changed };
  }

  // A month no snapshot covers and nothing frozen: leave it as it is.

  // --------------------------------------------------------------- totals ----
  function entriesFor(data, key, coachId, type) {
    const mo = data.months[key];
    if (!mo) return [];
    return mo.entries
      .filter(e => e.coachId === coachId && (!type || e.type === type))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1
                       : (a.time || "") < (b.time || "") ? -1 : (a.time || "") > (b.time || "") ? 1 : 0));
  }

  // Identical to the old app's sum, on purpose: hours of every row marked done,
  // times the coach's rate.
  function coachTotals(data, key, coach) {
    const all = entriesFor(data, key, coach.id);
    let doneLessons = 0, lessonHours = 0, extraHours = 0, cancelled = 0;
    all.forEach(e => {
      if (!e.done) { if (e.type === "regular") cancelled++; return; }
      const h = Number(e.hours) || 0;
      if (e.type === "regular") { doneLessons++; lessonHours += h; }
      else { extraHours += h; }
    });
    const hours = lessonHours + extraHours;
    return { doneLessons, lessonHours, extraHours, hours, cancelled,
             pay: hours * (Number(coach.rate) || 0) };
  }

  // ------------------------------------------------------------ migration ----
  // Applied to whatever was loaded, cloud or cache. Additive only: nothing the
  // old version wrote is removed, so an old copy of the app still opens it.
  // Returns true when something was set that must be saved once (evSince).
  function normalize(data, snaps, now) {
    let mustSave = false;
    if (!data || typeof data !== "object") return { data: null, mustSave };
    if (!Array.isArray(data.coaches)) data.coaches = [];
    if (!data.months || typeof data.months !== "object") data.months = {};
    data.coaches.forEach(c => {
      if (!c.id) c.id = uid();
      c.name = String(c.name || "Coach");
      c.rate = Number(c.rate) >= 0 ? Number(c.rate) : 0;
      normalizeCoachSlots(c);
    });
    // link coaches to their Eversports name once; after that it is a setting
    // (skipped while no schedule is loaded, so an offline first start cannot
    // mark everyone as "not on Eversports" for good)
    const trainers = allTrainers(snaps);
    const norm = s => String(s || "").trim().toLowerCase();
    const firstWord = s => norm(s).split(/\s+/)[0];
    data.coaches.forEach(c => {
      if (c.ev !== undefined || !trainers.length) return;
      // the full name, else the first name when only one Eversports coach has it
      let t = trainers.find(t => norm(t.name) === norm(c.name));
      if (!t) {
        const same = trainers.filter(t => t.name && firstWord(t.name) === firstWord(c.name));
        if (same.length === 1) t = same[0];
      }
      c.ev = t ? t.id : null;
      mustSave = true;
    });
    Object.values(data.months).forEach(mo => {
      if (!Array.isArray(mo.entries)) mo.entries = [];
      // same back-fill the old version did on load for its own rows
      mo.entries.forEach(e => {
        if (e.type !== "regular" || e.src === "ev") return;
        const c = data.coaches.find(x => x.id === e.coachId);
        if (!e.slotId && c && c.slots.length) e.slotId = c.slots[0].id;
        if (!e.time) {
          const sl = c ? c.slots.find(x => x.id === e.slotId) : null;
          if (sl) e.time = sl.start;
        }
      });
    });
    if (!data.evSince) {
      data.evSince = monthKey(now.getFullYear(), now.getMonth());
      mustSave = true;
    }
    return { data, mustSave };
  }

  // ------------------------------------------------------------ CSV rows ----
  function exportRows(data, key) {
    const DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const rows = [["Coach", "Type", "Date", "Weekday", "Time", "Classes", "Status", "Reason",
                   "Eversports", "Hours", "Rate", "Pay", "Note"]];
    let grand = 0;
    const lines = [];
    data.coaches.forEach(coach => {
      entriesFor(data, key, coach.id).forEach(e => {
        const hours = e.done ? (Number(e.hours) || 0) : 0;
        const pay = hours * (Number(coach.rate) || 0);
        const evs = e.src === "ev" && e.ev
          ? (e.ev.gone ? "no longer listed" : e.ev.cancelled ? "cancelled" : "listed")
          : (e.type === "regular" ? "not from Eversports" : "");
        rows.push([coach.name, e.type, e.date, DOW[dowOf(e.date)], e.time || "",
                   e.ev && e.ev.classes ? e.ev.classes.map(c => c.name).join(" + ") : "",
                   e.done ? "done" : "cancelled", e.done ? "" : (e.cancelReason || ""),
                   evs, String(hours), String(coach.rate), pay.toFixed(2), e.note || ""]);
      });
      const t = coachTotals(data, key, coach);
      grand += t.pay;
      lines.push({ name: coach.name, lessons: t.doneLessons, hours: t.hours, extra: t.extraHours, pay: t.pay });
    });
    rows.push([]);
    rows.push(["", "", "", "", "", "", "", "", "", "", "", "GRAND TOTAL", grand.toFixed(2)]);
    return { rows, lines, grand };
  }
  function toCSV(rows) {
    return rows.map(r => r.map(cell => {
      const s = String(cell == null ? "" : cell);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(",")).join("\n");
  }

  root.CTRACK_ENGINE = {
    EV_REASON, REASONS,
    pad2, ymd, monthKey, parseMonthKey, monthFirst, monthLast, dowOf, todayOf, shiftKey, uid,
    parseSnapshot, pickSnapshot, newestSnapshot, monthsCovered, keepPulls,
    trainerName, allTrainers, breaksIn, freshness, beforeSwitch, needsCheck,
    evKey, expectedFor, applyExpected, evInfo, lockOf, reconcileMonth, legacyEnsure,
    entriesFor, coachTotals, normalize, exportRows, toCSV, legacyUntouched
  };
})(typeof window !== "undefined" ? window : globalThis);
