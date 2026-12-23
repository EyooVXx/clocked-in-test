// Clocked In engine. One set of rules shared by the app (browser), the server and the AI connection.
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make();
  else root.CI = make();
})(typeof self !== "undefined" ? self : this, function () {
  const MIN = 60e3, HOUR = 3600e3, DAY = 864e5;
  const CATS = { work: "Work", study: "Study", meet: "Meetings", health: "Health", life: "Life" };
  const KINDS = {
    clockin: "Someone clocks in", done: "A task gets finished", assigned: "You get a task",
    due: "Your task is due", nudge: "Someone nudges you", message: "New messages", challenge: "Challenges",
  };
  const PRICE = 7;

  class Refused extends Error {}
  const no = m => { throw new Refused(m); };

  // Days are counted in the computer's own timezone, or in one person's timezone when the online server sets it.
  let ZONE = null; const zones = {};
  const off = t => { const p = {}; for (const x of zones[ZONE].formatToParts(t)) p[x.type] = +x.value; return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000; };
  const fromWall = w => { const a = w - off(w); return w - off(a); };
  function inZone(z, fn) {
    if (z && !zones[z]) try { zones[z] = new Intl.DateTimeFormat("en-US", { timeZone: z, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }); } catch { z = "UTC"; if (!zones.UTC) return inZone("UTC", fn); }
    const was = ZONE; ZONE = z || null; try { return fn(); } finally { ZONE = was; }
  }
  const midnight = t => { if (ZONE) return fromWall(Math.floor((t + off(t)) / DAY) * DAY); const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; };
  const addDays = (t, n) => { if (ZONE) return fromWall(t + off(t) + n * DAY); const d = new Date(t); d.setDate(d.getDate() + n); return +d; };
  const weekday = t => ZONE ? new Date(t + off(t)).getUTCDay() : new Date(t).getDay();
  const weekStart = t => { const m = midnight(t); return addDays(m, -((weekday(m) + 6) % 7)); };
  const endOf = day => addDays(midnight(day), 1) - 1;

  // "friday", "tomorrow", "2026-12-28" -> end of that day. A weekday always means the next one coming up.
  function parseDue(v, now) {
    if (v == null || v === "") return null;
    if (typeof v === "number") return Number.isFinite(v) ? v : no("That due date isn't a date.");
    const s = String(v).trim().toLowerCase().replace(/^due\s+/, "");
    if (s === "none" || s === "no date") return null;
    if (s === "today") return endOf(now);
    if (s === "tomorrow") return endOf(addDays(midnight(now), 1));
    const names = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    const i = s.length >= 3 ? names.findIndex(n => n === s || n.slice(0, 3) === s) : -1;
    if (i >= 0) { let n = (i - weekday(now) + 7) % 7; return endOf(addDays(midnight(now), n || 7)); }
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s);
    if (m && ZONE) { const w = Date.UTC(+m[1], +m[2] - 1, +m[3]); if (new Date(w).getUTCDate() === +m[3] && new Date(w).getUTCMonth() === +m[2] - 1) return endOf(fromWall(w)); }
    else if (m) { const d = new Date(+m[1], +m[2] - 1, +m[3]); if (d.getMonth() === +m[2] - 1 && d.getDate() === +m[3]) return endOf(+d); }
    no(`I can't read "${v}" as a due date. Use a weekday, "tomorrow", or 2026-12-31.`);
  }

  function dueLabel(due, now) {
    if (!due) return "No due date";
    const n = Math.round((midnight(due) - midnight(now)) / DAY);
    if (n < 0) return n === -1 ? "1 day late" : `${-n} days late`;
    if (n === 0) return "Due today";
    if (n === 1) return "Due tomorrow";
    if (n < 7) return "Due " + new Date(due).toLocaleDateString("en-GB", { weekday: "long", timeZone: ZONE || undefined });
    return "Due " + new Date(due).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: ZONE || undefined });
  }
  const fmt = ms => { const m = Math.max(0, Math.round(ms / MIN)); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`; };

  // ---------- reading ----------
  const user = (s, id) => s.users[id] || no("I don't know that person.");
  const group = (s, id) => s.groups.find(g => g.id === id) || no("That group doesn't exist.");
  const inGroup = (g, u) => g.members.some(m => m.id === u);
  const task = (s, id) => s.tasks.find(t => t.id === id) || no("That task doesn't exist.");
  const live = (s, u) => s.sessions.find(x => x.u === u && !x.end) || null;
  const overlap = (x, a, b, now) => Math.max(0, Math.min(x.end || now, b) - Math.max(x.start, a));
  const total = (s, pick, a, b, now) => s.sessions.reduce((n, x) => pick(x) ? n + overlap(x, a, b, now) : n, 0);
  const myGroups = (s, u) => s.groups.filter(g => inGroup(g, u));

  function streak(s, u, now) {
    const days = new Set(s.sessions.filter(x => x.u === u && (x.end || now) - x.start >= 5 * MIN).map(x => midnight(x.start)));
    let d = midnight(now), n = 0;
    if (!days.has(d)) d = addDays(d, -1); // today isn't lost until it's over
    while (days.has(d)) { n++; d = addDays(d, -1); }
    return n;
  }
  const progress = (s, c, u, now) => total(s, x => x.u === u && x.g === c.g, c.start, c.end, now);

  // What one person is allowed to see. Solo sessions stay private.
  function viewFor(s, u) {
    const gs = new Set(myGroups(s, u).map(g => g.id));
    const seen = new Set([u]); s.groups.forEach(g => gs.has(g.id) && g.members.forEach(m => seen.add(m.id)));
    s.tasks.forEach(t => gs.has(t.g) && seen.add(t.who).add(t.by)); // people who left still have a name on old work
    return {
      ...s, me: u,
      users: Object.fromEntries(Object.entries(s.users).filter(([id]) => seen.has(id)).map(([id, x]) => [id, id === u ? x : { id, name: x.name, color: x.color }])),
      groups: s.groups.filter(g => gs.has(g.id)), messages: s.messages.filter(m => gs.has(m.g)), tasks: s.tasks.filter(t => gs.has(t.g)),
      sessions: s.sessions.filter(x => x.u === u || gs.has(x.g)), challenges: s.challenges.filter(c => gs.has(c.g)),
      notifs: s.notifs.filter(n => n.to === u), usage: { [u]: s.usage[u] || {} }, dueSent: {},
    };
  }

  // ---------- changing ----------
  function apply(s, me, a, now) {
    const who = user(s, me), id = p => newId(s, p);
    const text = (v, what, max = 200) => { const x = String(v == null ? "" : v).trim(); if (!x) no(`${what} can't be empty.`); if (x.length > max) no(`${what} is too long (max ${max} characters).`); return x; };
    const mine = gid => { const g = group(s, gid); if (!inGroup(g, me)) no("You're not in that group."); if (g.members.length < 2 && a.type !== "leaveGroup") no("A group needs at least 2 people. Send someone the invite link first."); return g; };
    const post = (g, kind, body, ref) => { const m = { id: id("m"), g, u: me, t: now, kind, text: body, ref: ref || null }; s.messages.push(m); return m; };
    const tell = (to, kind, title, body, g, ref) => {
      const p = s.users[to] && s.users[to].prefs; if (!p || p.kinds[kind] === false) return;
      if (g && p.muted.includes(g) && kind !== "assigned" && kind !== "due") return;
      s.notifs.push({ id: id("n"), to, from: me, t: now, kind, title, body, g: g || null, ref: ref || null, read: false });
      if (s.notifs.length > 600) s.notifs.splice(0, s.notifs.length - 600);
    };
    const others = (g, fn) => g.members.forEach(m => m.id !== me && fn(m.id));
    const stop = () => { const x = live(s, me); if (x) x.end = now; return x; };

    switch (a.type) {
      case "clockIn": {
        let t = null, g = null, title, cat = a.cat;
        if (a.task) {
          t = task(s, a.task); g = mine(t.g);
          if (t.done) no("That task is already done.");
          if (t.who !== me) no(`That task belongs to ${s.users[t.who].name}.`);
          title = t.title; cat = cat || t.cat;
        } else { title = text(a.title, "What you're working on", 80); if (a.g) g = mine(a.g); }
        cat = CATS[cat] ? cat : "work";
        const cur = live(s, me);
        if (cur && cur.title === title && cur.g === (g ? g.id : null)) return cur;
        stop();
        const x = { id: id("s"), u: me, g: g ? g.id : null, task: t ? t.id : null, title, cat, start: now, end: null };
        // Going back to the same thing within 10 minutes is a pause, not news.
        const again = g && s.sessions.some(y => y.u === me && y.g === x.g && y.title === title && y.end && now - y.start < 10 * MIN);
        s.sessions.push(x);
        if (g && !again) {
          post(g.id, "clockin", title, t ? t.id : null);
          others(g, o => tell(o, "clockin", `${who.name} started working`, `${title}${t && t.due ? `. ${dueLabel(t.due, now)}` : ""}. Lock in.`, g.id, t && t.id));
        }
        return x;
      }
      case "clockOut": { const x = stop(); if (!x) no("You're not clocked in."); return x; }
      case "addTask": {
        const g = mine(a.g), title = text(a.title, "The task", 120), w = a.who || me;
        if (!inGroup(g, w)) no("That person isn't in this group.");
        const t = { id: id("t"), g: g.id, title, who: w, by: me, area: String(a.area || (g.members.find(m => m.id === w) || {}).role || "").slice(0, 30), cat: CATS[a.cat] ? a.cat : "work", due: parseDue(a.due, now), made: now, done: null };
        s.tasks.push(t); post(g.id, "task", title, t.id);
        if (w !== me) tell(w, "assigned", `${who.name} gave you a task`, `${title}. ${dueLabel(t.due, now)}.`, g.id, t.id);
        return t;
      }
      case "setDue": {
        const t = task(s, a.task), g = mine(t.g); t.due = parseDue(a.due, now);
        if (t.who !== me) tell(t.who, "assigned", `${who.name} changed a due date`, `${t.title}. ${dueLabel(t.due, now)}.`, g.id, t.id);
        return t;
      }
      case "finishTask": {
        const t = task(s, a.task), g = mine(t.g);
        if (t.done) return t;
        if (t.who !== me && t.by !== me) no(`Only ${s.users[t.who].name} or ${s.users[t.by].name} can finish that task.`);
        t.done = now; const x = live(s, me); if (x && x.task === t.id) x.end = now;
        post(g.id, "done", t.title, t.id);
        const spent = total(s, y => y.task === t.id, 0, now, now);
        others(g, o => tell(o, "done", `${who.name} finished a task`, `${t.title}${spent >= MIN ? `, after ${fmt(spent)}` : ""}.`, g.id, t.id));
        return t;
      }
      case "reopenTask": { const t = task(s, a.task); mine(t.g); if (t.who !== me && t.by !== me) no("Only the people on that task can reopen it."); t.done = null; return t; }
      case "deleteTask": { const t = task(s, a.task); mine(t.g); if (t.by !== me) no(`Only ${s.users[t.by].name} can delete that task.`); s.tasks.splice(s.tasks.indexOf(t), 1); s.messages = s.messages.filter(m => m.ref !== t.id); return t; }
      case "nudge": {
        const g = mine(a.g), to = a.who; if (to === me) no("You can't nudge yourself."); if (!inGroup(g, to)) no("That person isn't in this group.");
        const last = s.notifs.filter(n => n.from === me && n.to === to && n.kind === "nudge").pop();
        if (last && now - last.t < 15 * MIN) no(`You nudged ${s.users[to].name} already. Try again in ${fmt(15 * MIN - (now - last.t) + MIN)}.`);
        const t = a.task ? task(s, a.task) : null; if (t && t.g !== g.id) no("That task is in another group.");
        tell(to, "nudge", `${who.name} says lock in`, t ? `${t.title}. ${dueLabel(t.due, now)}.` : `${g.name} is waiting for you.`, g.id, t && t.id);
        return { ok: true };
      }
      case "say": { const g = mine(a.g), m = post(g.id, "text", text(a.text, "The message", 2000)); others(g, o => tell(o, "message", `${who.name} in ${g.name}`, m.text.slice(0, 140), g.id)); return m; }
      case "addGroup": {
        const name = text(a.name, "The group name", 40), roles = a.roles || {};
        const ids = [...new Set([me, ...(a.members || [])])]; ids.forEach(u => user(s, u));
        if (ids.length < 2 && !s.online) no("A group needs at least 2 people. Add one more.");
        const g = { id: id("g"), name, ...(s.online ? { code: secret() } : {}), members: ids.map(u => ({ id: u, role: String(roles[u] || "").slice(0, 30) })) };
        s.groups.push(g); others(g, o => tell(o, "message", `${who.name} added you to ${name}`, "Say hi and pick up a task.", g.id)); return g;
      }
      case "joinGroup": {
        const g = s.groups.find(g => g.code && g.code === a.code) || no("That invite link doesn't work any more. Ask for a new one.");
        if (inGroup(g, me)) return g; if (g.members.length >= 30) no("That group is full.");
        g.members.push({ id: me, role: "" }); others(g, o => tell(o, "message", `${who.name} joined ${g.name}`, "Give them their first task.", g.id)); return g;
      }
      case "leaveGroup": {
        const g = mine(a.g); g.members = g.members.filter(m => m.id !== me); g.code = secret(); const x = live(s, me); if (x && x.g === g.id) x.end = now;
        const left = g.members.map(m => m.id); if (left.length) for (const t of s.tasks) if (t.g === g.id && !t.done && t.who === me) t.who = left.includes(t.by) ? t.by : left[0];
        others(g, o => tell(o, "message", `${who.name} left ${g.name}`, "Their open tasks went back to whoever gave them.", g.id)); return { ok: true };
      }
      case "setRole": { const g = mine(a.g), m = g.members.find(x => x.id === a.who) || no("That person isn't in this group."); m.role = String(a.role || "").trim().slice(0, 30); return g; }
      case "addChallenge": {
        const g = mine(a.g), hours = Number(a.hours), days = Number(a.days || 7);
        if (!(hours > 0 && hours <= 500)) no("Pick a goal between 1 and 500 hours."); if (!(days >= 1 && days <= 90)) no("A challenge can last 1 to 90 days.");
        const c = { id: id("c"), g: g.id, title: text(a.title, "The challenge name", 60), hours, start: midnight(now), end: endOf(addDays(midnight(now), days - 1)), by: me, won: [] };
        s.challenges.push(c); post(g.id, "challenge", c.title, c.id); others(g, o => tell(o, "challenge", `${who.name} started a challenge`, `${c.title}: ${hours} hours in ${days} days.`, g.id)); return c;
      }
      case "read": { s.notifs.forEach(n => { if (n.to === me && (!a.ids || a.ids.includes(n.id)) && (!a.g || n.g === a.g)) n.read = true; }); return { ok: true }; }
      case "prefs": {
        const p = who.prefs, v = a.set || {};
        if (v.kinds) for (const k in v.kinds) if (KINDS[k]) p.kinds[k] = !!v.kinds[k];
        if (["kaching", "coin", "off"].includes(v.sound)) p.sound = v.sound;
        if (Number.isFinite(v.volume)) p.volume = Math.min(1, Math.max(0, v.volume));
        if (v.quiet) { const ok = x => /^([01]\d|2[0-3]):[0-5]\d$/.test(x); p.quiet = { on: !!v.quiet.on, from: ok(v.quiet.from) ? v.quiet.from : p.quiet.from, to: ok(v.quiet.to) ? v.quiet.to : p.quiet.to }; }
        if (v.mute) { group(s, v.mute); p.muted = p.muted.includes(v.mute) ? p.muted.filter(x => x !== v.mute) : [...p.muted, v.mute]; }
        if (Number.isFinite(v.goal)) p.goal = Math.min(16, Math.max(1, v.goal));
        return p;
      }
      case "setPro": { who.pro = !!a.on; return { pro: who.pro }; }
      case "usage": {
        if (!["claude", "codex"].includes(a.app)) no("Unknown app.");
        const w = v => v && Number.isFinite(+v.pct) ? { pct: Math.max(0, Math.min(100, +v.pct)), resets: Number(v.resets) || null } : null;
        (s.usage[me] = s.usage[me] || {})[a.app] = { five: w(a.five), week: w(a.week), t: Number(a.t) || now }; return s.usage[me];
      }
      default: no("I don't know how to do that.");
    }
  }

  const newId = (s, p) => p + (s.online ? crypto.randomUUID().replace(/-/g, "").slice(0, 20) : (s.seq = (s.seq || 0) + 1).toString(36));
  const secret = () => crypto.randomUUID().replace(/-/g, "").slice(0, 20);

  // Runs every minute: due reminders and finished challenges. Each fires once.
  function sweep(s, now) {
    let changed = false; s.dueSent = s.dueSent || {};
    const push = (to, from, kind, title, body, g, ref) => {
      if (!s.users[to]) return; const p = s.users[to].prefs; if (p.kinds[kind] === false) return;
      s.notifs.push({ id: newId(s, "n"), to, from, t: now, kind, title, body, g, ref, read: false });
    };
    for (const t of s.tasks) {
      if (t.done || !t.due) continue;
      const n = inZone((s.users[t.who] || {}).tz || ZONE, () => Math.round((midnight(t.due) - midnight(now)) / DAY));
      const stage = n < 0 ? "late" : n === 0 ? "today" : n === 1 ? "tomorrow" : null; if (!stage) continue;
      const key = `${t.id}:${t.due}:${stage}`; if (s.dueSent[key]) continue;
      s.dueSent[key] = 1; changed = true;
      push(t.who, t.who, "due", { late: "This one is late", today: "Due today", tomorrow: "Due tomorrow" }[stage], `${t.title}.`, t.g, t.id);
    }
    for (const c of s.challenges) for (const m of group(s, c.g).members) {
      if (c.won.includes(m.id) || progress(s, c, m.id, now) < c.hours * HOUR) continue;
      c.won.push(m.id); changed = true;
      group(s, c.g).members.forEach(o => push(o.id, m.id, "challenge", o.id === m.id ? "You hit the goal" : `${s.users[m.id].name} hit the goal`, `${c.title}: ${c.hours} hours done.`, c.g, c.id));
    }
    return changed;
  }

  // Should this ring right now?
  function quietNow(p, now) {
    if (!p.quiet.on) return false;
    const d = new Date(ZONE ? now + off(now) : now), m = ZONE ? d.getUTCHours() * 60 + d.getUTCMinutes() : d.getHours() * 60 + d.getMinutes(), f = x => +x.slice(0, 2) * 60 + +x.slice(3), a = f(p.quiet.from), b = f(p.quiet.to);
    return a === b ? false : a < b ? m >= a && m < b : m >= a || m < b;
  }

  const newPrefs = () => ({ kinds: Object.fromEntries(Object.keys(KINDS).map(k => [k, true])), sound: "kaching", volume: .8, quiet: { on: false, from: "23:00", to: "08:00" }, muted: [], goal: 5 });

  // Example people and 12 weeks of example history, so every chart has something to show.
  function demo(now) {
    let r = 20261223; const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const mk = (id, name, color, pro) => ({ id, name, color, pro: !!pro, prefs: newPrefs() });
    const s = {
      v: 1, seq: 1000, demo: true, dueSent: {}, usage: {},
      users: { eyad: mk("eyad", "Eyad", "#12845A"), tomas: mk("tomas", "Tomáš", "#8B4BA8"), jacob: mk("jacob", "Jacob", "#D98A1F"), maja: mk("maja", "Maja", "#2B72BF") },
      groups: [
        { id: "g1", name: "Launch crew", members: [{ id: "eyad", role: "Product" }, { id: "tomas", role: "Funding" }, { id: "jacob", role: "Marketing" }, { id: "maja", role: "Design" }] },
        { id: "g2", name: "Exam duo", members: [{ id: "eyad", role: "" }, { id: "maja", role: "" }] },
      ], tasks: [], messages: [], sessions: [], challenges: [], notifs: [],
    };
    const things = {
      eyad: [["Build the app", "work", "g1"], ["Plan the launch", "work", "g1"], ["Team call", "meet", "g1"], ["Statistics revision", "study", "g2"], ["Gym", "health", null], ["Lunch", "life", null]],
      tomas: [["Investor list", "work", "g1"], ["Investor calls", "meet", "g1"], ["Pitch deck", "work", "g1"], ["Running", "health", null]],
      jacob: [["Short videos", "work", "g1"], ["Ad research", "study", "g1"], ["Team call", "meet", "g1"], ["Gym", "health", null]],
      maja: [["App screens", "work", "g1"], ["Brand research", "study", "g1"], ["Statistics revision", "study", "g2"], ["Yoga", "health", null]],
    };
    const pace = { eyad: .86, tomas: .7, jacob: .78, maja: .74 }, today = midnight(now);
    for (let d = 83; d >= 0; d--) {
      const day = addDays(today, -d), wk = [0, 6].includes(new Date(day).getDay());
      for (const u in things) {
        if (rnd() > (wk ? .5 : .96)) continue;
        let t = day + (8 + rnd() * 2.2) * HOUR; const n = Math.round((wk ? 2 : 4) * (pace[u] + (83 - d) / 260) + rnd() * 2);
        for (let i = 0; i < n; i++) {
          const x = things[u][Math.floor(Math.pow(rnd(), 1.4) * things[u].length)];
          const len = (x[1] === "life" ? 30 : 35 + rnd() * 85) * MIN, end = t + len;
          if (end > now - (u === "jacob" ? 40 : 3) * MIN || t > day + 23 * HOUR) break;
          s.sessions.push({ id: "s" + (s.seq++).toString(36), u, g: x[2], task: null, title: x[0], cat: x[1], start: Math.round(t), end: Math.round(end) });
          t = end + (12 + rnd() * 75) * MIN;
        }
      }
    }
    const T = (title, who, by, area, due, made, done, cat) => { const t = { id: "t" + (s.seq++).toString(36), g: "g1", title, who, by, area, cat: cat || "work", due: due == null ? null : endOf(addDays(today, due)), made: now - made * DAY, done: done == null ? null : now - done * DAY }; s.tasks.push(t); return t; };
    const old = [["Name the product", "eyad", "Product"], ["Landing page copy", "jacob", "Marketing"], ["Logo", "maja", "Design"], ["One-page pitch", "tomas", "Funding"], ["User interviews", "eyad", "Product"], ["First 10 testers", "jacob", "Marketing"], ["Colour system", "maja", "Design"], ["Budget sheet", "tomas", "Funding"], ["Competitor notes", "jacob", "Marketing"], ["App Store screenshots", "maja", "Design"], ["Pricing decision", "eyad", "Product"], ["Angel intro emails", "tomas", "Funding"]];
    old.forEach((o, i) => { const made = 78 - i * 6, done = made - 3 - Math.floor(rnd() * 5); T(o[0], o[1], "eyad", o[2], -(done + (rnd() < .25 ? 1 : -1)), made, Math.max(.4, done)); });
    const a = T("Send the deck to 10 investors", "tomas", "eyad", "Funding", 2, 2), b = T("Post 5 short videos", "jacob", "eyad", "Marketing", 5, 1.5), c = T("Design the paywall", "maja", "eyad", "Design", 1, 3), e = T("Ship the notification sounds", "eyad", "eyad", "Product", 0, 2), h = T("Book the launch venue", "eyad", "tomas", "Product", 4, 1), f = T("Find a grant we can apply for", "tomas", "eyad", "Funding", -1, 6);
    const M = (u, min, kind, text, ref) => s.messages.push({ id: "m" + (s.seq++).toString(36), g: "g1", u, t: now - min * MIN, kind, text, ref: ref || null });
    M("eyad", 214, "text", "Tasks for this week are in. Everyone got one."); M("eyad", 213, "task", a.title, a.id); M("eyad", 212, "task", b.title, b.id); M("eyad", 211, "task", c.title, c.id);
    M("tomas", 190, "text", "On it. First three investors already answered."); M("maja", 96, "text", "Paywall draft tonight, promise"); M("jacob", 24, "clockin", b.title, b.id);
    s.messages.push({ id: "m" + (s.seq++).toString(36), g: "g2", u: "maja", t: now - 300 * MIN, kind: "text", text: "Library at 4?", ref: null });
    const hrs = u => total(s, x => x.u === u && x.g === "g1", weekStart(now), now, now);
    s.sessions.push({ id: "s" + (s.seq++).toString(36), u: "jacob", g: "g1", task: b.id, title: b.title, cat: "work", start: now - 24 * MIN, end: null });
    s.challenges.push({ id: "c1", g: "g1", title: "Launch week", hours: Math.max(20, Math.ceil(Math.max(...Object.keys(s.users).map(hrs)) / HOUR / 5) * 5 + 5), start: weekStart(now), end: endOf(addDays(weekStart(now), 6)), by: "eyad", won: [] });
    s.notifs.push({ id: "n1", to: "eyad", from: "jacob", t: now - 24 * MIN, kind: "clockin", title: "Jacob started working", body: `${b.title}. ${dueLabel(b.due, now)}. Lock in.`, g: "g1", ref: b.id, read: false });
    sweep(s, now); s.notifs.sort((x, y) => x.t - y.t);
    return s;
  }

  return { inZone, MIN, HOUR, DAY, CATS, KINDS, PRICE, Refused, midnight, addDays, weekStart, endOf, parseDue, dueLabel, fmt, live, overlap, total, streak, progress, myGroups, viewFor, apply, sweep, quietNow, newPrefs, demo };
});
