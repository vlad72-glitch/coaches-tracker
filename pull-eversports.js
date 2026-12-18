/* Coaches Tracker: pull the Win and Swim class timetable from Eversports.
   The app turns this file into a bookmark (Menu > Update from Eversports).
   Click the bookmark while the Win and Swim classes page on eversports.nl is
   open: it reads the timetable from 3 months back to about 9 months ahead
   through Eversports' own page, then opens the tracker with it. Nothing is sent
   anywhere else; the schedule travels in the address after the # sign, which
   browsers never send to a server. */
(async () => {
  const APP = "__APP__";
  const FACILITY = 79636;
  const PAGE = "https://www.eversports.nl/scl/win-and-swim";
  if (!/(^|\.)eversports\.nl$/.test(location.hostname)) {
    if (confirm("Open the Win and Swim classes page on Eversports first, then click this bookmark again.\n\nGo there now?")) location.href = PAGE;
    return;
  }
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;z-index:2147483647;left:50%;top:24px;transform:translateX(-50%);background:#13212b;color:#fff;font:600 15px -apple-system,system-ui,sans-serif;padding:14px 18px;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.3)";
  box.textContent = "Reading the Eversports timetable…";
  document.body.appendChild(box);
  const pad = n => String(n).padStart(2, "0");
  const iso = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - 3, 1);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));        /* back to Monday */
  const WEEKS = 56;
  const weeks = [];
  for (let i = 0; i < WEEKS; i++) { const d = new Date(start); d.setDate(d.getDate() + 7 * i); weeks.push(iso(d)); }
  const trainers = [], classes = [], tokens = [], notices = {};
  const tIdx = (id, name) => { let i = trainers.findIndex(t => t[0] === id); if (i < 0) { trainers.push([id, name || ""]); i = trainers.length - 1; } else if (name && !trainers[i][1]) trainers[i][1] = name; return i; };
  const cIdx = (id, name) => { let i = classes.findIndex(c => c[0] === id); if (i < 0) { classes.push([id, name]); i = classes.length - 1; } return i; };
  async function week(startDate) {
    const r = await fetch("/api/eventsession/calendar?facilityId=" + FACILITY + "&startDate=" + startDate + "&activeEventType=class", { credentials: "omit" });
    if (!r.ok) throw new Error("Eversports answered " + r.status + " for the week of " + startDate);
    const j = await r.json();
    const doc = new DOMParser().parseFromString(j.data.html, "text/html");
    const seen = new Set(), rows = [];
    doc.querySelectorAll("li.calendar__slot").forEach(s => {
      const u = s.getAttribute("data-uuid");
      if (seen.has(u)) return;
      seen.add(u);
      const sr = ((s.querySelector(".sr-only") || {}).textContent || "").match(/(\d\d)\/(\d\d)\/(\d{4})/);
      const tm = ((s.querySelector(".session-time") || {}).textContent || "").match(/(\d\d):(\d\d)\D+(\d+)/);
      if (!sr || !tm) return;
      const name = ((s.querySelector(".session-name") || {}).textContent || "").trim();
      const ell = [...s.querySelectorAll(".ellipsis")].map(e => e.textContent.trim());
      const cancelled = /Cancelled|Abgesagt|Geannuleerd/i.test(s.textContent);
      rows.push({ date: sr[3] + "-" + sr[2] + "-" + sr[1], y: sr[3].slice(2), mo: sr[2], d: sr[1], hh: tm[1], mm: tm[2], min: +tm[3],
                  group: s.getAttribute("data-group-id") || name, name,
                  tr: s.getAttribute("data-trainer-uuid") || "", trName: cancelled ? "" : (ell[ell.length - 1] || ""), cancelled });
    });
    return rows;
  }
  try {
    const all = [];
    for (let i = 0; i < weeks.length; i += 6) {
      box.textContent = "Reading the Eversports timetable… " + Math.round(i / weeks.length * 100) + "%";
      (await Promise.all(weeks.slice(i, i + 6).map(week))).forEach(r => all.push(...r));
    }
    all.sort((a, b) => (a.date + a.hh + a.mm + a.group) < (b.date + b.hh + b.mm + b.group) ? -1 : 1);
    all.forEach(r => {
      if (!r.tr) {                                   /* a notice such as a holiday, not a class */
        const n = notices[r.name] || (notices[r.name] = [r.date, r.date]);
        if (r.date < n[0]) n[0] = r.date;
        if (r.date > n[1]) n[1] = r.date;
        return;
      }
      tokens.push(r.y + r.mo + r.d + r.hh + r.mm + (r.min === 60 ? "" : "/" + r.min) + "c" + cIdx(r.group, r.name) + "t" + tIdx(r.tr, r.trName) + (r.cancelled ? "x" : ""));
    });
    /* the pull counts only up to the Sunday that ends the week of the last
       class or notice Eversports listed: later weeks are unknown, not empty */
    let lastKnown = "";
    all.forEach(r => { if (r.date > lastKnown) lastKnown = r.date; });
    const last = new Date(start); last.setDate(last.getDate() + 7 * WEEKS - 1);
    if (lastKnown) {
      const [ly, lm, ld] = lastKnown.split("-").map(Number);
      const end = new Date(ly, lm - 1, ld); end.setDate(end.getDate() + (7 - end.getDay()) % 7);
      if (end < last) last.setTime(end.getTime());
    }
    const snap = { v: 1, source: PAGE, pulledAt: new Date().toISOString(), from: weeks[0], to: iso(last),
                   trainers, classes, breaks: Object.entries(notices).map(([t, r]) => [r[0], r[1], t]), s: tokens.join(" ") };
    box.textContent = "Got " + tokens.length + " classes. Opening the tracker…";
    location.href = APP + "#ev=" + encodeURIComponent(JSON.stringify(snap));
  } catch (e) {
    box.style.background = "#9f1a1a";
    box.textContent = "Could not read Eversports: " + (e && e.message || e) + ". Reload this page and try again.";
    setTimeout(() => box.remove(), 9000);
  }
})();
