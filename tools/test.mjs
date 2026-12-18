// node tools/test.mjs   — checks the engine against the real Eversports snapshot.
// Deterministic: "today" is pinned to 17 Dec 2026, the day the snapshot was pulled.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ctx = { crypto: globalThis.crypto, Date, Math, JSON, console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, "engine.js"), "utf8"), ctx);
const E = ctx.CTRACK_ENGINE;
const RAW = JSON.parse(fs.readFileSync(path.join(ROOT, "eversports.json"), "utf8"));
const SNAP = E.parseSnapshot(RAW);
const NOW = new Date(2026, 11, 17, 18, 0);

let fails = 0, passes = 0;
function ok(cond, msg) { if (cond) passes++; else { fails++; console.log("FAIL:", msg); } }
function eq(a, b, msg) { ok(JSON.stringify(a) === JSON.stringify(b), msg + "\n   got  " + JSON.stringify(a) + "\n   want " + JSON.stringify(b)); }
const clone = o => JSON.parse(JSON.stringify(o));

// ------------------------------------------------ the old app's logic ----
// Copied from index.html at commit 3a13ced, only the parts that decide what a
// month shows and what it pays. The golden check runs both on the same doc.
const OLD = (() => {
  let n = 0; const uid = () => "old-" + (++n);
  function cleanDays(arr) { if (!Array.isArray(arr)) return []; return [...new Set(arr.filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort(); }
  function normalizeCoach(c) {
    if (!Array.isArray(c.slots)) {
      const days = Array.isArray(c.weekdays) ? c.weekdays : (typeof c.weekday === "number" ? [c.weekday] : []);
      c.slots = [{ id: uid(), weekdays: cleanDays(days), start: c.start || "18:00", end: c.end || "19:00", hours: Number(c.durationHours) > 0 ? Number(c.durationHours) : 1 }];
    }
    c.slots.forEach(sl => { if (!sl.id) sl.id = uid(); sl.weekdays = cleanDays(sl.weekdays); sl.start = sl.start || "18:00"; sl.end = sl.end || "19:00"; sl.hours = Number(sl.hours) > 0 ? Number(sl.hours) : 1; });
    c.slots.sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
    delete c.weekday; delete c.weekdays; delete c.start; delete c.end; delete c.durationHours;
    return c;
  }
  const pad2 = n => String(n).padStart(2, "0");
  const ymd = (y, m, d) => y + "-" + pad2(m + 1) + "-" + pad2(d);
  function dowOf(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d).getDay(); }
  function normalizeLoaded(data) {
    data.coaches.forEach(normalizeCoach);
    Object.values(data.months || {}).forEach(mo => (mo.entries || []).forEach(e => {
      if (e.type !== "regular") return;
      const c = data.coaches.find(x => x.id === e.coachId);
      if (!e.slotId && c && c.slots.length) e.slotId = c.slots[0].id;
      if (!e.time) { const sl = c ? c.slots.find(x => x.id === e.slotId) : null; if (sl) e.time = sl.start; }
    }));
  }
  function ensureMonth(data, key, now) {
    if (!data.months[key]) data.months[key] = { entries: [] };
    const month = data.months[key];
    const [y, mm] = key.split("-").map(Number); const m = mm - 1;
    const dim = new Date(y, m + 1, 0).getDate();
    data.coaches.forEach(c => c.slots.forEach(sl => {
      for (let d = 1; d <= dim; d++) {
        if (!sl.weekdays.includes(new Date(y, m, d).getDay())) continue;
        const dateStr = ymd(y, m, d);
        if (!month.entries.some(e => e.type === "regular" && e.coachId === c.id && e.slotId === sl.id && e.date === dateStr))
          month.entries.push({ id: uid(), date: dateStr, coachId: c.id, slotId: sl.id, type: "regular", time: sl.start, hours: sl.hours, done: true, cancelReason: null, note: "" });
      }
    }));
    const todayStr = ymd(now.getFullYear(), now.getMonth(), now.getDate());
    month.entries = month.entries.filter(e => {
      if (e.type !== "regular") return true;
      if (e.date < todayStr) return true;
      const c = data.coaches.find(x => x.id === e.coachId); if (!c) return true;
      const sl = c.slots.find(x => x.id === e.slotId);
      if (sl && sl.weekdays.includes(dowOf(e.date))) return true;
      const untouched = e.done === true && !e.cancelReason && !e.note && (!sl || e.hours === sl.hours);
      return !untouched;
    });
  }
  function coachPay(data, key, coach) {
    let h = 0; (data.months[key].entries || []).forEach(e => { if (e.coachId === coach.id && e.done) h += Number(e.hours) || 0; });
    return h * (Number(coach.rate) || 0);
  }
  return { normalizeLoaded, ensureMonth, coachPay };
})();

// ---------------------------------------------------------- fixtures ----
function fixture(shape) {
  const mobina = shape === "slots"
    ? { id: "c-mob", name: "Mobina", rate: 30, slots: [{ id: "s-mob", weekdays: [1, 4], start: "18:30", end: "19:30", hours: 1 }] }
    : shape === "weekdays"
      ? { id: "c-mob", name: "Mobina", rate: 30, weekdays: [1, 4], start: "18:30", end: "19:30", durationHours: 1 }
      : { id: "c-mob", name: "Mobina", rate: 30, weekday: 1, start: "18:30", end: "19:30", durationHours: 1 };
  const kesler = { id: "c-kes", name: "Kesler", rate: 30, slots: [
    { id: "s-k16", weekdays: [6], start: "16:00", end: "17:00", hours: 1 },
    { id: "s-k17", weekdays: [6], start: "17:00", end: "18:00", hours: 1 } ] };
  const slotM = shape === "slots" ? "s-mob" : undefined;   // old shapes back-fill on load
  const row = (date, coachId, slotId, extra) => Object.assign({ id: "r-" + coachId + date + (slotId || ""), date, coachId, slotId, type: "regular", time: undefined, hours: 1, done: true, cancelReason: null, note: "" }, extra || {});
  return {
    coaches: [mobina, kesler],
    months: {
      "2026-10": { entries: [
        row("2026-10-05", "c-mob", slotM), row("2026-10-08", "c-mob", slotM, { done: false, cancelReason: "holiday" }),
        row("2026-10-03", "c-kes", "s-k16", { hours: 1.5, note: "ran long" }),
        { id: "x-1", date: "2026-10-20", coachId: "c-kes", type: "extra", hours: 1, done: true, cancelReason: null, note: "private" } ] },
      "2026-11": { entries: [ row("2026-11-02", "c-mob", slotM, { note: "subbed by Vlad", done: false, cancelReason: "coach unavailable" }) ] },
      "2026-12": { entries: [
        row("2026-12-03", "c-mob", slotM, { time: "18:30", done: false, cancelReason: "coach unavailable" }),
        row("2026-12-07", "c-mob", slotM, { time: "18:30", note: "great group" }),
        row("2026-12-10", "c-mob", slotM, { time: "18:30" }),
        row("2026-12-05", "c-kes", "s-k16", { time: "16:00" }),
        row("2026-12-05", "c-kes", "s-k17", { time: "17:00" }),
        row("2026-12-12", "c-kes", "s-k17", { time: "17:00", hours: 2 }),
        row("2026-12-26", "c-kes", "s-k16", { time: "16:00" }),   // Christmas break, untouched: must go
        { id: "x-2", date: "2026-12-12", coachId: "c-kes", type: "extra", hours: 1, done: true, cancelReason: null, note: "private 17:00" } ] }
    }
  };
}

const lessons = (data, key, coachId) => E.entriesFor(data, key, coachId, "regular")
  .map(e => e.date.slice(5) + " " + e.time + " " + (e.done ? "done" : "cancelled:" + e.cancelReason) + (e.edited ? " *" : "") + (e.note ? " [" + e.note + "]" : ""));

// --------------------------------------------------------- snapshot ----
ok(SNAP, "eversports.json parses");
ok(SNAP.sessions.length === 612, "612 classes in the snapshot, got " + SNAP.sessions.length);
ok(SNAP.sessions.every(s => s.trainer), "every class has a coach");
eq(SNAP.breaks.map(b => b.from + ".." + b.to), ["2026-07-06..2026-08-31", "2026-12-22..2027-01-03"], "two breaks");
ok(E.parseSnapshot(Object.assign({}, RAW, { s: RAW.s + " garbage" })) === null, "a bad token rejects the whole snapshot");
ok(E.parseSnapshot(Object.assign({}, RAW, { v: 2 })) === null, "unknown version rejected");

// ------------------------------------------------------- each shape ----
for (const shape of ["slots", "weekdays", "weekday"]) {
  const T = "[" + shape + "] ";
  const data = fixture(shape);
  const { mustSave } = E.normalize(data, [SNAP], NOW);
  ok(mustSave, T + "first load asks to save once (evSince + coach links)");
  eq(data.evSince, "2026-12", T + "evSince is the month of first run");
  eq(data.coaches.map(c => c.ev), ["7ae2c923-c718-4da1-9f33-83be842774bb", "5af89338-7d6f-4be0-9722-71f4a4c86607"], T + "coaches linked to Eversports by name");
  ok(data.coaches.every(c => Array.isArray(c.slots) && c.slots.length), T + "old coach shapes upgraded to slots");

  // golden: past months show exactly what the old app showed and paid
  const old = clone(fixture(shape));
  OLD.normalizeLoaded(old);
  for (const key of ["2026-09", "2026-10", "2026-11"]) {
    OLD.ensureMonth(old, key, NOW);
    const r = E.reconcileMonth(data, key, [SNAP]);
    eq(r.lock, "legacy", T + key + " is frozen as logged");
    old.coaches.forEach((c, i) => {
      const t = E.coachTotals(data, key, data.coaches[i]);
      eq(t.pay, OLD.coachPay(old, key, c), T + key + " " + c.name + " pays the same as the old app");
    });
    eq(data.months[key].entries.length, old.months[key].entries.length, T + key + " same number of rows as the old app");
  }

  // December: follows Eversports
  const r = E.reconcileMonth(data, "2026-12", [SNAP]);
  ok(r.snap && !r.lock, T + "December is open and covered");
  eq(lessons(data, "2026-12", "c-mob"), [
    "12-03 19:30 cancelled:coach unavailable *",       // your cancellation carried over
    "12-07 18:30 done [great group]",                  // your note carried over
    "12-10 19:30 done",                                // cancelled on Eversports: still taught until you cancel it
    "12-14 18:30 done",
    "12-17 19:30 done",
    "12-19 16:00 done",                                // Mobina took Saturday 16:00
    "12-21 18:30 done"
  ], T + "Mobina's December matches Eversports, cancellations left to you");
  const m1210 = data.months["2026-12"].entries.find(e => e.coachId === "c-mob" && e.date === "2026-12-10");
  ok(m1210.ev.cancelled && E.needsCheck(m1210), T + "10 Dec is flagged as cancelled on Eversports, to check");
  eq(lessons(data, "2026-12", "c-kes"), [
    "12-05 16:00 done",
    "12-05 17:00 done",                                // Aquaphobia ran, Beginner cancelled: one hour
    "12-12 16:00 done",
    "12-12 17:00 cancelled:cancelled in Eversports",   // you had set 2 h; both classes cancelled
    "12-19 17:00 done"                                 // Beginner + Aquaphobia: one row, one hour
  ].map(s => s === "12-12 17:00 cancelled:cancelled in Eversports" ? "12-12 17:00 done *" : s), T + "Kesler's December matches Eversports, your 2 h kept");
  const k1219 = data.months["2026-12"].entries.find(e => e.coachId === "c-kes" && e.date === "2026-12-19");
  eq(k1219.ev.classes.map(c => c.name), ["Aquaphobia Class", "Beginner Lesson"], T + "both Saturday 17:00 classes named on the row");
  eq(k1219.hours, 1, T + "two classes at once pay one hour");
  ok(!data.months["2026-12"].entries.some(e => e.date >= "2026-12-22" && e.type === "regular"), T + "no lessons in the winter break");
  ok(data.months["2026-12"].entries.some(e => e.type === "extra" && e.id === "x-2"), T + "extra sessions kept");
  const t = E.coachTotals(data, "2026-12", data.coaches[0]);
  eq([t.doneLessons, t.hours, t.pay, t.cancelled], [6, 6, 180, 1], T + "Mobina December totals (only your own cancellation)");
  const tk = E.coachTotals(data, "2026-12", data.coaches[1]);
  eq([tk.doneLessons, tk.lessonHours, tk.extraHours, tk.pay], [5, 6, 1, 210], T + "Kesler December totals (12 Dec 2 h kept, + 1 h extra)");

  // idempotent
  const snapAfter = JSON.stringify(data.months["2026-12"]);
  const r2 = E.reconcileMonth(data, "2026-12", [SNAP]);
  ok(!r2.changed, T + "second reconcile changes nothing");
  eq(JSON.stringify(data.months["2026-12"]), snapAfter, T + "second reconcile leaves the month byte-identical");

  // January: back on 4 Jan, nothing in the break
  E.reconcileMonth(data, "2027-01", [SNAP]);
  const jan = E.entriesFor(data, "2027-01", "c-mob", "regular");
  ok(jan.length && jan[0].date === "2027-01-04", T + "January starts Mon 4 Jan");
  eq(E.breaksIn(SNAP, "2027-01").map(b => b.title), ["Winter holiday - lessons resume 4 Jan"], T + "January shows the break notice");

  // a newer pull: Kesler's 19 Dec now cancelled, Mobina's 21 Dec gone, 14 Dec now cancelled
  const raw2 = clone(RAW);
  raw2.pulledAt = "2026-12-20T10:00:00+01:00";
  raw2.s = raw2.s.split(" ").map(tk => {
    if (tk === "2612191700c3t5") return "2612191700c3t5x";
    if (tk === "2612191700c1t5") return "2612191700c1t5x";
    if (tk === "2612141830c1t6") return "2612141830c1t6x";
    return tk;
  }).filter(tk => tk !== "2612211830c1t6").join(" ");
  const SNAP2 = E.parseSnapshot(raw2);
  ok(SNAP2, T + "second snapshot parses");
  // note on 14 Dec so it survives; edit nothing else
  data.months["2026-12"].entries.find(e => e.coachId === "c-mob" && e.date === "2026-12-14").note = "warm-up only";
  E.reconcileMonth(data, "2026-12", [SNAP, SNAP2]);
  eq(lessons(data, "2026-12", "c-mob"), [
    "12-03 19:30 cancelled:coach unavailable *",
    "12-07 18:30 done [great group]",
    "12-10 19:30 done",
    "12-14 18:30 done [warm-up only]",                                // cancelled in the newer pull: flagged, still taught
    "12-17 19:30 done",
    "12-19 16:00 done"                                                // 21 Dec gone, untouched: dropped
  ], T + "newer pull updates untouched lessons and drops removed ones");
  const k19 = data.months["2026-12"].entries.find(e => e.coachId === "c-kes" && e.date === "2026-12-19");
  ok(k19.done && k19.ev.cancelled && E.needsCheck(k19), T + "Kesler 19 Dec cancelled in the newer pull: flagged, not cancelled");
  k19.kept = true;
  ok(!E.needsCheck(k19), T + "tapping Taught (kept) clears the flag");

  // paid lock freezes the month against any later pull
  data.months["2026-12"].paid = { at: "2027-01-02T09:00:00Z" };
  const frozen = JSON.stringify(data.months["2026-12"]);
  const r3 = E.reconcileMonth(data, "2026-12", [SNAP]);   // the older pull would revert 14 Dec
  eq(r3.lock, "paid", T + "paid month reports its lock");
  eq(JSON.stringify(data.months["2026-12"]), frozen, T + "paid month untouched by any pull");
  delete data.months["2026-12"].paid;

  // rebuilding a frozen old month from Eversports keeps your work
  data.months["2026-10"].unlocked = true;
  E.reconcileMonth(data, "2026-10", [SNAP]);
  const oct = lessons(data, "2026-10", "c-mob");
  ok(oct.includes("10-08 19:30 cancelled:holiday *"), T + "rebuilt October keeps your cancellation (" + oct.join(" | ") + ")");
  ok(oct.includes("10-05 18:30 done"), T + "rebuilt October has Mobina's Monday");
  const ko = lessons(data, "2026-10", "c-kes");
  ok(ko.includes("10-03 16:00 done * [ran long]"), T + "rebuilt October keeps Kesler's 1.5 h and note (" + ko.join(" | ") + ")");
  eq(data.months["2026-10"].entries.find(e => e.coachId === "c-kes" && e.date === "2026-10-03" && e.time === "16:00").hours, 1.5, T + "1.5 h carried");
}

// --------------------------------------------- a coach Eversports lacks ----
{
  const data = { coaches: [{ id: "c-x", name: "Someone New", rate: 25, slots: [] }], months: {} };
  E.normalize(data, [SNAP], NOW);
  ok(data.coaches[0].ev === null, "a coach with no Eversports name stays unlinked");
  E.reconcileMonth(data, "2026-12", [SNAP]);
  eq(E.entriesFor(data, "2026-12", "c-x").length, 0, "an unlinked coach gets no lessons, only extras you add");
}

// ---------------------------------------- no schedule loaded yet ----
{
  const data = fixture("slots");
  E.normalize(data, [], NOW);
  ok(data.coaches.every(c => c.ev === undefined), "with no schedule loaded, coaches stay unlinked-for-now, not 'not on Eversports'");
  E.normalize(data, [SNAP], NOW);
  ok(data.coaches.every(c => typeof c.ev === "string"), "and link once the schedule arrives");
}

// ------------------------------------------- a month no pull covers ----
{
  const data = fixture("slots"); E.normalize(data, [SNAP], NOW);
  const r = E.reconcileMonth(data, "2027-07", [SNAP]);
  ok(r.snap === null && !r.changed, "July 2027 is outside the pull and left alone");
}

// ------------------------------------------------------------- CSV ----
{
  const data = fixture("slots"); E.normalize(data, [SNAP], NOW);
  E.reconcileMonth(data, "2026-12", [SNAP]);
  const { rows, grand } = E.exportRows(data, "2026-12");
  eq(rows[0].length, 13, "CSV header has 13 columns");
  eq(grand, 390, "CSV grand total = Mobina 180 + Kesler 210");
  ok(E.toCSV([["a,b", 'q"t']]) === '"a,b","q""t"', "CSV quoting");
}

// ------------------------------------------- pull end date, empty pull ----
{
  eq(SNAP.to, "2027-07-04", "eversports.json still counts to 4 Jul 2027 (last class Mon 28 Jun)");
  const short = clone(RAW);
  short.to = "2027-09-26";                                   // read 56 weeks, but…
  short.s = short.s.split(" ").filter(t => t < "2703").join(" ");   // …classes listed only to Feb 2027
  const S = E.parseSnapshot(short);
  ok(S.to <= "2027-03-07" && S.to >= "2027-02-22", "a pull counts only to the Sunday after its last class (" + S.to + ")");
  ok(E.pickSnapshot([S], "2027-04") === null, "April 2027 is not covered by a pull that lists nothing there");
  const empty = Object.assign(clone(RAW), { s: "", breaks: [] });
  const SE = E.parseSnapshot(empty);
  ok(SE && SE.empty && E.pickSnapshot([SE], "2026-12") === null, "an empty pull covers nothing");
}

// ------------------------------------------------- keeping every pull ----
{
  const p1 = Object.assign(clone(RAW), { pulledAt: "2026-12-18T10:00:00+01:00", from: "2026-09-28", to: "2027-07-04" });
  const p2 = Object.assign(clone(RAW), { pulledAt: "2027-02-10T10:00:00+01:00", from: "2026-10-26", to: "2027-07-04" });
  const p3 = Object.assign(clone(RAW), { pulledAt: "2027-03-01T10:00:00+01:00", from: "2026-11-30", to: "2027-07-04" });
  eq(E.keepPulls([p1, p2], [SNAP]).map(r => r.pulledAt), [p1.pulledAt, p2.pulledAt], "an older pull stays while it is the newest for October");
  eq(E.keepPulls([p2, p3], [SNAP]).map(r => r.pulledAt), [p2.pulledAt, p3.pulledAt], "p2 kept for November");
  const p4 = Object.assign(clone(RAW), { pulledAt: "2027-03-02T10:00:00+01:00", from: "2026-10-26", to: "2027-07-04" });
  eq(E.keepPulls([p2, p3, p4], [SNAP]).map(r => r.pulledAt), [p4.pulledAt], "pulls a newer one fully replaces are dropped");
  eq(E.keepPulls([p1, p1], [SNAP]).length, 1, "the same pull is stored once");
  const S1 = E.parseSnapshot(p1), S2 = E.parseSnapshot(p2);
  ok(E.pickSnapshot([SNAP, S1, S2], "2026-10") === S1 && E.pickSnapshot([SNAP, S1, S2], "2026-12") === S2, "each month uses the newest pull that covers it");
}

// -------------------------------------- a coach not linked to Eversports ----
{
  const data = fixture("slots"); E.normalize(data, [SNAP], NOW);
  data.coaches[0].ev = null;                                   // Mobina unlinked (name mismatch)
  const before = E.coachTotals(data, "2026-12", data.coaches[0]).pay;
  const r = E.reconcileMonth(data, "2026-12", [SNAP]);
  eq(E.coachTotals(data, "2026-12", data.coaches[0]).pay, before, "an unlinked coach keeps the pay of the lessons already logged");
  eq(lessons(data, "2026-12", "c-mob").length, 3, "and keeps exactly those lessons");
  ok(r.changed, "first reconcile changes Kesler");
  ok(!E.reconcileMonth(data, "2026-12", [SNAP]).changed, "second reconcile changes nothing");
  data.coaches[0].ev = "7ae2c923-c718-4da1-9f33-83be842774bb";   // linked later
  E.reconcileMonth(data, "2026-12", [SNAP]);
  ok(lessons(data, "2026-12", "c-mob")[0] === "12-03 19:30 cancelled:coach unavailable *", "linking later converts the rows and keeps your cancellation");
}

// --------------------------------------------- linking by first name ----
{
  const data = { coaches: [{ id: "a", name: "Mobina K.", rate: 30, slots: [] }, { id: "b", name: "kesler", rate: 30, slots: [] }], months: {} };
  E.normalize(data, [SNAP], NOW);
  eq(data.coaches.map(c => c.ev), ["7ae2c923-c718-4da1-9f33-83be842774bb", "5af89338-7d6f-4be0-9722-71f4a4c86607"], "first name and case do not stop the link");
}

// --------------------------------------------- exact start time first ----
{
  const data = fixture("slots"); E.normalize(data, [SNAP], NOW);
  // Saturday 5 Dec: Eversports has Kesler at 16:00 and 17:00. The 16:30 row comes
  // first and has no exact match; the 16:00 row must still get 16:00.
  data.months["2026-12"].entries = data.months["2026-12"].entries.filter(e => !(e.coachId === "c-kes" && e.date === "2026-12-05"));
  data.months["2026-12"].entries.unshift(
    { id: "q1", date: "2026-12-05", coachId: "c-kes", slotId: "s-k17", type: "regular", time: "16:30", hours: 1, done: false, cancelReason: "holiday", note: "" },
    { id: "q2", date: "2026-12-05", coachId: "c-kes", slotId: "s-k16", type: "regular", time: "16:00", hours: 1, done: true, cancelReason: null, note: "on time" });
  E.reconcileMonth(data, "2026-12", [SNAP]);
  const sat = lessons(data, "2026-12", "c-kes").filter(l => l.startsWith("12-05"));
  eq(sat, ["12-05 16:00 done [on time]", "12-05 17:00 cancelled:holiday *"], "exact time wins, the other row takes the nearest class");
}

// ------------------------------------- paid on an old month, freshness ----
{
  const data = fixture("slots"); E.normalize(data, [SNAP], NOW);
  E.reconcileMonth(data, "2026-10", [SNAP]);
  ok(E.lockOf(data, "2026-10") === "legacy" && E.beforeSwitch(data, "2026-10"), "October is from before the switch");
  data.months["2026-10"].paid = { at: "2026-11-01T09:00:00Z" };
  ok(E.lockOf(data, "2026-10") === "paid" && E.beforeSwitch(data, "2026-10"), "an old month can be marked paid and is still from before the switch");
  delete data.months["2026-10"].paid;
  eq(E.lockOf(data, "2026-10"), "legacy", "unlocking it goes back to as logged, not to Eversports");

  E.reconcileMonth(data, "2026-12", [SNAP]);
  const f = E.freshness(data, "2026-12", SNAP, new Date(2026, 11, 18, 20, 0));
  eq([f.unchecked, f.ahead], [1, 3], "18 Dec: the 17 Dec 19:30 class is after the 17:00 pull; 3 lessons still ahead");
  data.months["2026-12"].entries.find(e => e.coachId === "c-mob" && e.date === "2026-12-17").edited = true;
  eq(E.freshness(data, "2026-12", SNAP, new Date(2026, 11, 18, 20, 0)).unchecked, 0, "a lesson you set yourself is not 'unchecked'");
  const g = E.freshness(data, "2026-12", SNAP, new Date(2026, 11, 17, 16, 0));
  eq(g.unchecked, 0, "nothing unchecked before the pull time");
}

console.log(fails ? `\n${fails} failed, ${passes} passed` : `All checks passed (${passes})`);
process.exit(fails ? 1 : 0);
