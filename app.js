const { HOUR, MIN, CATS, KINDS, PRICE, fmt, dueLabel, midnight, addDays, weekStart } = CI, { esc, wd, dm, hm } = Charts;
const $ = (q, r = document) => r.querySelector(q), $$ = (q, r = document) => [...r.querySelectorAll(q)];
const WIDGET = location.hash.startsWith("#widget"); // the small floating window on its own
let S = null, me = null, SERVER = false, apps = 1, seen = null, setup = null, pip = null;
const ui = { cat: "work", see: null, scope: "me", week: 0, wg: true, wpos: null, phoneTasks: false };
const store = { get: k => { try { return JSON.parse(localStorage.getItem("ci2_" + k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem("ci2_" + k, JSON.stringify(v)); } catch { /* private window */ } } };

/* ---------- data: the local server when it's there, this browser when it isn't ---------- */
let full = null, stream = null;
async function start() {
  if (Online.on) { Object.assign(ui, store.get("ui") || {}); ui.week = 0; return Online.start(); }
  me = store.get("me") || "eyad"; Object.assign(ui, store.get("ui") || {}); ui.week = 0;
  try { const r = await fetch("/api/people", { cache: "no-store" }); SERVER = r.ok && Array.isArray(await r.json()); } catch { SERVER = false; }
  if (SERVER) return listen();
  full = store.get("state") || CI.demo(Date.now()); if (!full.users[me]) me = "eyad"; sweepLocal(); take(CI.viewFor(full, me));
  addEventListener("storage", e => { if (e.key === "ci2_state" && e.newValue) { full = JSON.parse(e.newValue); take(CI.viewFor(full, me)); } });
  setInterval(sweepLocal, 30e3);
}
function sweepLocal() { if (CI.sweep(full, Date.now())) { store.set("state", full); if (S) take(CI.viewFor(full, me)); } }
function listen() {
  if (stream) stream.close(); stream = new EventSource(`/api/live?u=${encodeURIComponent(me)}${WIDGET ? "&w=1" : ""}`);
  stream.onmessage = e => { const d = JSON.parse(e.data); apps = d.apps; setup = d.setup; offline(false); take(d); };
  stream.onerror = () => offline(true);
}
let off = false; function offline(v) { if (v !== off) { off = v; if (S) draw(); } }
async function act(action, as) {
  try {
    if (Online.on) return await Online.act(action);
    if (SERVER) {
      let r; try { r = await fetch("/api/act", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ u: as || me, action }) }); } catch { throw new Error("Clocked In isn't running. Start the server and try again."); }
      const j = await r.json(); if (!r.ok) throw new Error(j.error); return j.result;
    }
    const next = structuredClone(full), out = CI.apply(next, as || me, action, Date.now()); CI.sweep(next, Date.now()); full = next; store.set("state", full); take(CI.viewFor(full, me)); return out;
  } catch (e) { toast({ title: e.message, cls: "bad" }); return null; }
}
function take(next) {
  S = next; const ids = S.notifs.map(n => n.id);
  if (!seen) seen = new Set(ids); else { const fresh = S.notifs.filter(n => !seen.has(n.id) && !n.read); ids.forEach(i => seen.add(i)); if (fresh.length) alertUser(fresh); }
  draw();
}
function switchTo(u) { me = u; seen = null; store.set("me", u); ui.see = null; if (ui.scope !== "me") ui.scope = "me"; if (SERVER) listen(); else take(CI.viewFor(full, me)); }

/* ---------- sound and notifications ---------- */
let ac = null; const bufs = {}, CUT = { kaching: 1.6, coin: .55, punch: .4 };
async function sound(name, vol) {
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === "suspended") await Promise.race([ac.resume(), new Promise(r => setTimeout(r, 300))]);
    if (ac.state !== "running") return false;
    if (!bufs[name]) bufs[name] = await ac.decodeAudioData(await (await fetch(window.CI_ASSETS ? window.CI_ASSETS[name] : `assets/${name}.m4a`)).arrayBuffer());
    const s = ac.createBufferSource(), g = ac.createGain(), t = ac.currentTime, d = CUT[name]; s.buffer = bufs[name]; g.gain.setValueAtTime(vol, t); g.gain.setValueAtTime(vol, t + d - .08); g.gain.linearRampToValueAtTime(0, t + d); s.connect(g).connect(ac.destination); s.start(t, 0, d); return true;
  } catch { return false; }
}
addEventListener("pointerdown", () => { if (ac && ac.state === "suspended") ac.resume(); }, { capture: true });
// With several windows open only one of them rings.
function alertUser(list) {
  const at = route(), reading = n => n.kind === "message" && at[0] === "group" && at[1] === n.g && !document.hidden && document.hasFocus();
  const open = list.filter(reading); if (open.length) act({ type: "read", ids: open.map(n => n.id) });
  list = list.filter(n => !reading(n)); if (!list.length) return;
  if (WIDGET && apps > 0) return;
  list.slice(-3).forEach(toast);
  const p = S.users[me].prefs, ring = () => { if (p.sound !== "off" && !CI.quietNow(p, Date.now())) sound(p.sound, p.volume); banner(list[list.length - 1]); };
  if (navigator.locks) navigator.locks.request("ci2-ring", { ifAvailable: true }, l => { if (!l) return; ring(); return new Promise(r => setTimeout(r, 1500)); }); else ring();
}
function banner(n) {
  if (!("Notification" in window) || Notification.permission !== "granted" || (document.hasFocus() && !document.hidden) || CI.quietNow(S.users[me].prefs, Date.now())) return;
  const b = new Notification(n.title, { body: n.body, tag: n.id, silent: true }); b.onclick = () => { focus(); openNotif(n); b.close(); };
}
function toast(n) {
  const el = document.createElement("button"); el.className = "toast " + (n.cls || ""); const who = n.from && S.users[n.from];
  el.innerHTML = `${who ? face(who.id) : ""}<span><b>${esc(n.title)}</b>${esc(n.body || "")}</span>`; el.onclick = () => { el.remove(); if (n.id) openNotif(n); };
  $("#toasts").append(el); setTimeout(() => el.remove(), 7000);
}
function openNotif(n) { act({ type: "read", ids: [n.id] }); if (n.g) location.hash = `#/group/${n.g}`; }

/* ---------- pieces ---------- */
const route = () => (location.hash.replace(/^#\/?/, "") || "now").split("/");
const live = u => CI.live(S, u), unread = f => S.notifs.filter(n => !n.read && (!f || f(n))).length;
const grp = id => S.groups.find(g => g.id === id);
const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return [s / 3600, s / 60 % 60, s % 60].map(x => String(Math.floor(x)).padStart(2, "0")).join(":"); };
const since = t => `<span data-since="${t}">${clock(Date.now() - t)}</span>`;
const face = (u, small) => { const x = S.users[u]; return `<span class="face ${small ? "s" : ""} ${live(u) ? "on" : ""}" style="background:${esc(x.color)};${x.color === "#D98A1F" ? "color:#0B3B2E" : ""}" aria-hidden="true">${esc([...x.name][0])}</span>`; };
const ago = t => { const d = Date.now() - t; return d < MIN ? "just now" : midnight(t) === midnight(Date.now()) ? hm(t) : d < 6 * CI.DAY ? `${wd(t)} ${hm(t)}` : dm(t); };
const opts = (l, v) => l.map(([k, n]) => `<option value="${esc(k)}"${k === v ? " selected" : ""}>${esc(n)}</option>`).join("");
const asset = n => window.CI_ASSETS ? window.CI_ASSETS[n] : `assets/${n}.jpg`;
const LOGO = `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="17" cy="16" r="10.5" fill="none" stroke="#DDEBE1" stroke-opacity=".3" stroke-width="3.6"/><path d="M17 5.5A10.5 10.5 0 1 1 6.5 16" fill="none" stroke="#DDEBE1" stroke-width="3.6" stroke-linecap="round"/><circle cx="6.5" cy="16" r="4.2" fill="#FFC83D"/></svg>`;

function ticket(t, o = {}) {
  const now = Date.now(), n = t.due ? Math.round((midnight(t.due) - midnight(now)) / CI.DAY) : null, late = !t.done && n != null && n < 0, today = !t.done && n === 0, x = live(t.who), on = x && x.task === t.id, mine = t.who === me;
  const stub = t.done ? `<div class="hole"></div>Done ${esc(ago(t.done))}` : !t.due ? "No due date" : late ? `<b>Late</b>${-n === 1 ? "1 day" : `${-n} days`}` : today ? "<b>Today</b>due" : n === 1 ? `tomorrow<b>${wd(t.due)}</b>` : n < 7 ? `due<b>${wd(t.due)}</b>` : `due<b>${esc(dm(t.due))}</b>`;
  return `<div class="tk ${t.done ? "done" : late ? "late" : today ? "today" : ""}"><div class="stub" title="${esc(t.done ? "Done" : dueLabel(t.due, now))}">${stub}</div><div class="in"><div class="grow" style="min-width:120px"><div class="t">${esc(t.title)}</div>
    <div class="sub">${o.noWho ? esc(o.group ? grp(t.g).name : t.area) : `${esc(S.users[t.who].name)}${t.area ? `, ${esc(t.area)}` : ""}`}${on ? ` <b style="color:var(--live)">${since(x.start)}</b>` : ""}${t.by === me && !t.done ? ` <button class="plain" style="padding:0;font-weight:560" data-do="edit" data-id="${t.id}" aria-label="Change ${esc(t.title)}">Edit</button>` : ""}</div></div>
    ${t.done ? (mine || t.by === me ? `<button class="plain sub" data-do="reopen" data-id="${t.id}">Reopen</button>` : "") : mine ? `${on ? `<button class="btn quiet small" data-do="out">Clock out</button>` : `<button class="btn small" data-do="in" data-id="${t.id}">Clock in</button>`}<button class="btn quiet small" data-do="finish" data-id="${t.id}">Done</button>` : on ? "" : `<button class="btn quiet small" data-do="nudge" data-id="${t.id}" data-u="${t.who}" data-g="${t.g}">Nudge</button>`}</div></div>`;
}

// The day's seal: banknote line work that inks itself in as the daily goal fills up.
function seal(f) {
  const N = 90; let b = "";
  for (let i = 0; i < N; i++) { const a = i * 360 / N, on = i / N < f; b += `<ellipse cx="200" cy="112" rx="33" ry="82" transform="rotate(${a} 200 200)" fill="none" stroke="${on ? "#0B3B2E" : "#A9C6B5"}" stroke-width="${on ? 1.15 : .7}"/>`; }
  for (let i = 0; i < 60; i++) b += `<ellipse cx="200" cy="112" rx="9" ry="19" transform="rotate(${i * 6} 200 200)" fill="none" stroke="${i / 60 < f ? "#12845A" : "#BDD3C5"}" stroke-width=".9"/>`;
  return `<svg viewBox="0 0 400 400" aria-hidden="true">${b}<circle cx="200" cy="200" r="84" fill="var(--mint)"/></svg>`;
}

const invite = g => `<div class="row"><input type="text" readonly value="${esc(location.origin + location.pathname)}#/join/${esc(g.code)}" aria-label="Invite link" style="flex:1;min-width:200px"><button type="button" class="btn gold" data-do="copy">Copy link</button></div>`;

/* ---------- pages ---------- */
const P = {};
P.now = () => {
  const now = Date.now(), x = live(me), u = S.users[me], day = CI.total(S, y => y.u === me, midnight(now), now, now), goal = u.prefs.goal * HOUR, t = x && x.task && S.tasks.find(t => t.id === x.task);
  const mine = S.tasks.filter(t => !t.done && t.who === me).sort((a, b) => (a.due || 9e15) - (b.due || 9e15)), others = Object.keys(S.users).filter(k => k !== me && S.groups.some(g => g.members.some(m => m.id === k))).sort((a, b) => !!live(b) - !!live(a));
  const st = CI.streak(S, me, now), see = ui.see && grp(ui.see) ? ui.see : "";
  return `<div class="hero"><div class="seal">${seal(Math.min(1, day / goal))}<div class="in"><div class="num" id="daytotal">${fmt(day)}</div><div class="sub">of ${u.prefs.goal}h today</div></div></div>
  <div>${x ? `<h1>${esc(x.title)}</h1><div class="clock num">${since(x.start)}</div><div class="row"><button class="btn gold" data-do="out">Clock out</button>${t ? `<button class="btn quiet" data-do="finish" data-id="${t.id}">Mark task done</button>` : ""}<span class="sub">${x.g && grp(x.g) ? `${esc(grp(x.g).name)} can see this` : "Only you can see this"}</span></div>`
    : `<h1>What are you working on?</h1><form class="punch" data-form="in"><input type="text" id="what" maxlength="80" placeholder="Pitch deck, revision, gym" aria-label="What are you working on" autocomplete="off"><button class="btn gold">Clock in</button></form>
    <div class="pick" role="group" aria-label="Category">${Object.entries(CATS).map(([k, n]) => `<button data-do="cat" data-v="${k}" aria-pressed="${ui.cat === k}">${n}</button>`).join("")}</div>
    <div class="pick" role="group" aria-label="Who gets told" style="margin-top:10px"><button data-do="see" data-v="" aria-pressed="${!see}">Just me</button>${S.groups.map(g => `<button data-do="see" data-v="${g.id}" aria-pressed="${see === g.id}">Tell ${esc(g.name)}</button>`).join("")}</div>`}
  </div></div>
  <div class="split"><div><section class="block"><h2>Your tasks</h2>${mine.map(t => ticket(t, { noWho: true, group: true })).join("") || `<p class="sub">Nothing open. Pick up a task in one of your groups.</p>`}</section></div>
  <div><section class="block"><h2>Friends</h2><div class="list">${others.map(k => { const y = live(k), g = S.groups.find(g => g.members.some(m => m.id === k)); return `<div>${face(k)}<div class="grow"><b>${esc(S.users[k].name)}</b><div class="sub cut">${y ? esc(y.title) : "Not clocked in"}</div></div>${y ? `<b class="num">${since(y.start)}</b>` : `<button class="btn quiet small" data-do="nudge" data-u="${k}" data-g="${g.id}">Nudge</button>`}</div>`; }).join("") || `<p class="sub" style="margin-bottom:12px">Make a group and send your friends the link.</p><button class="btn small" data-do="newgroup">New group</button>`}</div></section>
  <section class="block"><h2>${st ? `${st}-day streak` : "Start a streak"}</h2><p class="sub">${st ? "Clock at least 5 minutes a day to keep it." : "Clock in for 5 minutes today and it begins."}</p></section></div></div>`;
};

P.group = id => {
  const g = grp(id); if (!g) return `<h1>That group isn't here</h1><p class="sub">You may not be a member. Pick another one from the menu.</p>`;
  if (g.members.length < 2) return `<div class="gate" style="padding:0"><div><img class="art" src="${asset("tickets")}" alt=""></div><div><h1>${esc(g.name)} needs one more</h1><p style="margin:10px 0 18px;max-width:46ch">A group starts at 2 people. Send this link to a friend. Once they join, you can chat and give out tasks.</p>${invite(g)}</div></div>`;
  const now = Date.now(), msgs = S.messages.filter(m => m.g === g.id).slice(-150), tasks = S.tasks.filter(t => t.g === g.id), ch = S.challenges.filter(c => c.g === g.id && c.end > now), muted = S.users[me].prefs.muted.includes(g.id);
  const line = m => {
    const n = esc(S.users[m.u] ? S.users[m.u].name : "Someone"), t = m.ref && tasks.find(t => t.id === m.ref);
    if (m.kind === "clockin") return `<div class="event">${face(m.u, 1)}<span>${n} started working: ${esc(m.text)}, ${ago(m.t)}</span></div>`;
    if (m.kind === "done") return `<div class="event done">${face(m.u, 1)}<span>${n} finished ${esc(m.text)}</span></div>`;
    if (m.kind === "challenge") return `<div class="event plain2">${n} started the challenge ${esc(m.text)}</div>`;
    if (m.kind === "task") return t ? `<div class="msg card ${m.u === me ? "me" : ""}">${face(m.u)}<div><div class="w">${m.u === me ? "You" : n} gave ${t.who === me ? "you" : esc(S.users[t.who].name)} a task, ${ago(m.t)}</div>${ticket(t)}</div></div>` : "";
    return `<div class="msg ${m.u === me ? "me" : ""}">${m.u === me ? "" : face(m.u)}<div><div class="w">${m.u === me ? "" : `${n}, `}${ago(m.t)}</div><div class="b">${esc(m.text)}</div></div></div>`;
  };
  return `<div class="roomgrid ${ui.phoneTasks ? "tasks" : ""}"><div class="chat"><header><div class="grow"><h2 class="cut">${esc(g.name)}</h2><div class="sub">${g.members.filter(m => live(m.id) && live(m.id).g === g.id).length} of ${g.members.length} working now</div></div>
    <button class="btn quiet small onlyphone" data-do="phonetasks">${ui.phoneTasks ? "Chat" : "Tasks"}</button><button class="btn quiet small" data-do="mute" data-g="${g.id}">${muted ? "Unmute" : "Mute"}</button>${g.code ? `<button class="btn quiet small" data-do="invite" data-g="${g.id}">Invite</button>` : ""}<button class="btn small" data-do="newtask" data-g="${g.id}">Give a task</button></header>
    <div class="log" id="log">${msgs.map(line).join("") || `<div style="margin:auto;text-align:center;max-width:340px"><img class="art" src="${asset("tickets")}" alt=""><p class="sub">Say hi, or give someone their first task.</p></div>`}</div>
    <form class="send" data-form="say" data-g="${g.id}"><input type="text" id="say-${g.id}" maxlength="2000" placeholder="Message ${esc(g.name)}" aria-label="Message" autocomplete="off"><button class="btn">Send</button></form></div>
  <aside class="panel">${ch.map(c => { const l = g.members.map(m => [m.id, CI.progress(S, c, m.id, now)]).sort((a, b) => b[1] - a[1]), left = Math.ceil((c.end - now) / CI.DAY); return `<section class="race"><h2>${esc(c.title)}</h2><p class="sub">First to ${c.hours}h. ${left === 1 ? "Ends today" : `${left} days left`}.</p>${l.map(([u, v]) => `<div class="lane"><b class="cut">${esc(S.users[u].name)}</b><div class="bar"><i style="width:${Math.min(100, v / HOUR / c.hours * 100)}%;background:${esc(S.users[u].color)}"></i></div><span>${fmt(v)}</span></div>`).join("")}</section>`; }).join("")}
    <div class="row" style="justify-content:space-between;margin-bottom:14px"><h2>Who does what</h2>${ch.length ? "" : `<button class="btn quiet small" data-do="newchallenge" data-g="${g.id}">Start a challenge</button>`}</div>
    ${g.members.map(m => { const l = tasks.filter(t => t.who === m.id), open = l.filter(t => !t.done).sort((a, b) => (a.due || 9e15) - (b.due || 9e15)), done = l.filter(t => t.done && now - t.done < 7 * CI.DAY).sort((a, b) => b.done - a.done).slice(0, 2); return `<section class="person"><div class="who">${face(m.id)}<div class="grow"><h3>${esc(S.users[m.id].name)}</h3><div class="sub">${esc(m.role || "No role yet")}</div></div><button class="plain sub" data-do="role" data-g="${g.id}" data-u="${m.id}" aria-label="Change role for ${esc(S.users[m.id].name)}">Role</button></div>${[...open, ...done].map(t => ticket(t, { noWho: true })).join("") || `<p class="sub">No open tasks.</p>`}</section>`; }).join("")}</aside></div>`;
};

P.time = () => {
  if (ui.scope !== "me" && !grp(ui.scope)) ui.scope = "me";
  const now = Date.now(), from = addDays(weekStart(now), ui.week * 7), g = grp(ui.scope), pick = g ? x => x.g === g.id : x => x.u === me, to = Math.min(now, addDays(from, 7));
  const a = CI.total(S, pick, from, to, now), pf = addDays(from, -7), b = CI.total(S, pick, pf, ui.week ? from : pf + (now - from), now), d = a - b;
  const sec = (id, cls, h, p) => `<section class="${cls}"><h2>${h}</h2><p class="sub">${p}</p><div class="chart" data-chart="${id}"></div></section>`;
  return `<div class="top"><div><div class="big num">${fmt(a)}</div><p class="sub" style="font-size:17px;margin-top:6px">${g ? `${esc(g.name)} together, ` : ""}${ui.week ? `${g ? "week" : "Week"} of ${dm(from)}` : `${g ? "this" : "This"} week so far`}. ${Math.abs(d) < 5 * MIN ? "About the same as" : `${fmt(Math.abs(d))} ${d > 0 ? "more" : "less"} than`} ${ui.week ? "the week before" : "at this point last week"}.</p></div>
    <div class="row"><button class="btn quiet small" data-do="week" data-v="-1" ${ui.week <= -10 ? "disabled" : ""}>Earlier week</button><button class="btn quiet small" data-do="week" data-v="1" ${ui.week >= 0 ? "disabled" : ""}>Later week</button></div></div>
  <div class="pick" role="group" aria-label="Whose time" style="margin-bottom:30px"><button data-do="scope" data-v="me" aria-pressed="${!g}">Just me</button>${S.groups.map(x => `<button data-do="scope" data-v="${x.id}" aria-pressed="${g === x}">${esc(x.name)}</button>`).join("")}</div>
  <div class="charts">${sec("week", "w7", "Hours each day", g ? "Stacked by person" : "Stacked by category")}${sec("top", "w5", "Where the time went", "Biggest activities this week")}
  ${sec("lanes", "wide", g ? "Who worked when today" : "When you worked", g ? "Gaps are time off the clock" : "Each row is one day")}
  ${sec("pace", "", "Ahead or behind?", "Hours added up through the week")}${sec("hours", "", "Best hour of the day", "Average over the last 4 weeks")}
  ${sec("heat", "", "Last 12 weeks", "Darker means more hours")}${sec("tasks", "", "Tasks finished", "Each week, on time or late")}</div>`;
};
function charts() {
  const now = Date.now(), from = addDays(weekStart(now), ui.week * 7);
  $$("[data-chart]").forEach(el => { const w = el.clientWidth, open = el.querySelector("details[open]"); if (!w) return; const c = Charts[el.dataset.chart](w, S, { scope: ui.scope, u: me, from, now }); el.innerHTML = c.svg + c.key + c.table; if (open && $("details", el)) $("details", el).open = true; });
}

P.alerts = () => {
  const p = S.users[me].prefs, l = [...S.notifs].reverse().slice(0, 40), perm = "Notification" in window ? Notification.permission : "none";
  return `<div class="top"><h1>Notifications</h1>${unread() ? `<button class="btn quiet small" data-do="readall">Mark all as read</button>` : ""}</div><div class="split"><div>
    ${l.map(n => `<button class="alert ${n.read ? "" : "new"}" data-do="notif" data-id="${n.id}">${S.users[n.from] ? face(n.from) : ""}<span class="grow"><b>${esc(n.title)}</b><span class="sub" style="display:block">${esc(n.body)}</span></span><span class="sub">${ago(n.t)}</span></button>`).join("") || `<img class="art" src="${asset("register")}" alt=""><p class="sub">Quiet so far. When a friend clocks in, you'll hear it here.</p>`}</div>
  <div><section class="block"><img class="art" src="${asset("register")}" alt="" style="margin:-20px 0 -8px"><h2>Sound</h2><div class="pick" role="group" aria-label="Sound" style="margin:10px 0">${[["kaching", "Ka-ching"], ["coin", "One coin"], ["off", "Silent"]].map(([k, n]) => `<button data-do="snd" data-v="${k}" aria-pressed="${p.sound === k}">${n}</button>`).join("")}</div>
    <div class="set"><label>Volume <input type="range" min="0" max="1" step="0.05" value="${p.volume}" data-set="volume"></label><label>Quiet hours <input type="checkbox" data-set="quiet" ${p.quiet.on ? "checked" : ""}></label></div>
    ${p.quiet.on ? `<div class="two" style="margin-top:10px"><label>From <input type="time" value="${p.quiet.from}" data-set="qfrom"></label><label>Until <input type="time" value="${p.quiet.to}" data-set="qto"></label></div>` : ""}</section>
    <section class="block"><h2>Tell me when</h2><div class="set">${Object.entries(KINDS).map(([k, n]) => `<label>${n}<input type="checkbox" data-set="kind" data-k="${k}" ${p.kinds[k] ? "checked" : ""}></label>`).join("")}</div></section>
    ${Online.on ? `<section class="block"><h2>When the app is closed</h2><p class="sub" style="margin:4px 0 10px">${perm === "granted" ? "On for this device. It uses your device's own sound. The ka-ching plays while Clocked In is open." : perm === "denied" ? "Blocked in your browser's settings for this page." : "Get told on this device, even with Clocked In closed."}</p>${perm === "granted" || perm === "denied" ? "" : `<button class="btn" data-do="perm">Turn on</button>`}</section>` : perm === "default" ? `<section class="block"><h2>On your screen</h2><p class="sub" style="margin:4px 0 10px">Get a banner when Clocked In is behind another window.</p><button class="btn" data-do="perm">Allow banners</button></section>` : perm === "denied" ? `<p class="sub block">Banners are blocked in your browser's settings for this page.</p>` : ""}
    <section class="block"><h2>Daily goal</h2><label style="margin-top:8px;max-width:160px"><span class="sub">Hours a day</span><input type="number" min="1" max="16" value="${p.goal}" data-set="goal"></label></section>${Online.on ? `<section class="block"><h2>Account</h2><p class="sub" style="margin:4px 0 10px">Signed in as ${esc(S.users[me].name)}.</p><button class="btn quiet" data-do="signout">Sign out</button></section>` : ""}</div></div>`;
};

P.ai = () => {
  const pro = S.users[me].pro, u = S.usage[me] || {}, node = setup && setup.node, dir = setup && setup.dir, q = x => JSON.stringify(x);
  const use = [["claude", "Claude"], ["codex", "Codex"]].map(([k, n]) => `<div style="margin-bottom:18px"><h3>${n}</h3>${u[k] ? useRows(u[k], 1) + `<p class="sub" style="font-size:13px">Read ${ago(u[k].t)}</p>` : `<p class="sub">${k === "claude" ? "Shows up after you add the status line below and use Claude Code once." : "Shows up after you use Codex on this Mac."}</p>`}</div>`).join("");
  return `<div class="hero"><img class="art" src="${asset("robot")}" alt=""><div><h1>Your AI works inside Clocked In</h1><p style="font-size:18px;max-width:52ch;margin:12px 0 18px">Tell Claude or Codex to clock you in, give Tomáš a task or show where your week went. Your usage limits sit in the floating widget.</p>
    <div class="row" style="align-items:baseline"><span class="price num">$${PRICE}</span><span class="sub">a month, cancel any time</span></div><div class="row" style="margin-top:14px">${pro ? `<button class="btn quiet" data-do="pro" data-v="">Turn Pro off</button><b>Pro is on</b>` : `<button class="btn plum" data-do="pro" data-v="1">Turn on Pro</button>`}</div><p class="sub" style="margin-top:8px">Preview version: no card, nothing is charged.</p></div></div>
  <div class="split"><div>${pro ? (setup ? `<section class="block"><h2>Connect Claude</h2><p>Put this in Claude's config file, under mcpServers, then restart Claude.</p><pre>"clocked-in": {
  "command": ${esc(q(node))},
  "args": [${esc(q(dir + "/mcp/server.js"))}]
}</pre></section><section class="block"><h2>Connect Codex</h2><p>Add this to ~/.codex/config.toml.</p><pre>[mcp_servers.clocked-in]
command = ${esc(q(node))}
args = [${esc(q(dir + "/mcp/server.js"))}]</pre></section><section class="block"><h2>Show Claude's limits</h2><p>Add this to ~/.claude/settings.json. Claude Code then passes its 5-hour and weekly percentages to the widget.</p><pre>"statusLine": {
  "type": "command",
  "command": ${esc(q(`"${node}" "${dir}/mcp/claude-usage.js"`))}
}</pre></section>` : `<section class="block"><h2>Connect Claude or Codex</h2><p>This needs the version that runs on your computer. ${Online.on ? "It doesn't reach the online test version yet." : "Start it with node server.js and come back to this page."}</p></section>`)
    : `<section class="block"><h2>What you can say</h2><div class="list"><div>"Clock me in on the pitch deck and tell the Launch crew."</div><div>"Give Tomáš a funding task, due Friday."</div><div>"Who is working right now?"</div><div>"Where did my time go this week?"</div></div></section>`}</div>
  <div><section class="block"><h2>Usage limits</h2>${pro ? use : `<p class="sub">Turn on Pro to see how much of your Claude and Codex limits you have used.</p>`}</section><section class="block"><h2>The widget</h2><p style="margin-bottom:12px">Drag it anywhere. Pop it out to keep it above your other windows.</p><div class="row"><button class="btn plum" data-do="wg">${ui.wg ? "Hide widget" : "Show widget"}</button>${"documentPictureInPicture" in window ? `<button class="btn quiet" data-do="pop">Pop out</button>` : ""}</div></section></div></div>`;
};

/* ---------- widget ---------- */
const useRows = (x, dark) => { const r = (n, w) => { if (!w) return ""; const over = w.resets && w.resets < Date.now(), pct = over ? 0 : Math.round(w.pct); return `<span>${n}</span><div class="bar" ${dark ? 'style="background:var(--mint-2)"' : ""}><i style="width:${pct}%;${dark ? "background:var(--plum)" : ""}"></i></div><span title="${w.resets && !over ? `Resets ${esc(ago2(w.resets))}` : ""}">${pct}%</span>`; }; return dark ? `<div style="display:grid;grid-template-columns:70px 1fr 40px;gap:6px 10px;align-items:center">${r("5 hours", x.five)}${r("Week", x.week)}</div>` : [r("5h", x.five), r("week", x.week)]; };
const ago2 = t => `${wd(t)} ${hm(t)}`;
function widgetHtml(mode) {
  const x = live(me), next = S.tasks.filter(t => !t.done && t.who === me).sort((a, b) => (a.due || 9e15) - (b.due || 9e15))[0], on = Object.keys(S.users).filter(k => k !== me && live(k)), u = S.usage[me] || {}, n = S.notifs.filter(n => !n.read).pop();
  const rows = ["claude", "codex"].flatMap(k => u[k] ? [["five", "5h"], ["week", "week"]].filter(([w]) => u[k][w]).map(([w, l]) => { const v = u[k][w], pct = v.resets && v.resets < Date.now() ? 0 : Math.round(v.pct); return `<span>${k === "claude" ? "Claude" : "Codex"} ${l}</span><div class="bar"><i style="width:${pct}%"></i></div><span>${pct}%</span>`; }) : []).join("");
  return `<div class="wg"><div class="grip" ${mode === "page" ? "data-drag" : ""}><span class="grow">${on.length ? `${esc(on.map(k => S.users[k].name).join(", "))} working` : "Nobody else is working"}</span>${mode === "page" ? `${"documentPictureInPicture" in window ? `<button data-do="pop">Pop out</button>` : ""}<button data-do="wg" aria-label="Hide widget">Hide</button>` : ""}</div>
    <div class="row" style="flex-wrap:nowrap"><div class="grow">${x ? `<div class="num">${since(x.start)}</div>` : `<h3>Off the clock</h3>`}<div class="cut">${esc(x ? x.title : next ? `Next: ${next.title}` : "Nothing open")}</div></div>${x ? `<button class="btn gold small" data-do="out">Clock out</button>` : next ? `<button class="btn gold small" data-do="in" data-id="${next.id}">Clock in</button>` : ""}</div>
    ${S.users[me].pro ? (rows ? `<div class="use">${rows}</div>` : `<div class="use" style="display:block">Use Claude or Codex once to see your limits.</div>`) : ""}${n ? `<div class="news cut">${esc(n.title)}</div>` : ""}</div>`;
}
function widget() {
  if (pip) { pip.document.body.innerHTML = widgetHtml("pip"); return; }
  let el = $("#widget"); if (!ui.wg || route()[0] === "group") { if (el) el.remove(); return; }
  if (!el) { el = document.createElement("div"); el.id = "widget"; document.body.append(el); }
  el.innerHTML = widgetHtml("page"); place(el);
}
function place(el) { const w = 290, h = el.offsetHeight || 150, p = ui.wpos || [1, 1]; el.style.left = Math.max(8, Math.min(innerWidth - w - 20, p[0] * innerWidth)) + "px"; el.style.top = Math.max(8, Math.min(innerHeight - h - 20, p[1] * innerHeight)) + "px"; }
async function pop() {
  try { pip = await documentPictureInPicture.requestWindow({ width: 310, height: 220 }); } catch { return toast({ title: "Your browser didn't allow the pop-out window.", cls: "bad" }); }
  $$("link[rel=stylesheet],style").forEach(s => pip.document.head.append(s.cloneNode(true))); pip.document.body.className = "pip"; pip.document.addEventListener("click", click); pip.addEventListener("pagehide", () => { pip = null; widget(); });
  const w = $("#widget"); if (w) w.remove(); widget();
}

/* ---------- frame ---------- */
function nav() {
  const r = route(), cur = (p, id) => r[0] === p && (!id || r[1] === id) ? 'aria-current="page"' : "", n = unread(), c = k => k ? `<span class="count">${k}</span>` : "";
  return [`<nav class="side" aria-label="Main"><div class="brand">${LOGO}Clocked In</div><a href="#/now" ${cur("now")}>Now</a><a href="#/time" ${cur("time")}>Time</a><a href="#/alerts" ${cur("alerts")}>Notifications ${c(n)}</a><a href="#/ai" ${cur("ai")}>AI and widget</a>
    <div class="sec">Groups</div>${S.groups.map(g => { const on = g.members.filter(m => live(m.id) && live(m.id).g === g.id).length, k = unread(n => n.g === g.id && n.kind === "message"); return `<a href="#/group/${g.id}" ${cur("group", g.id)}><span class="cut">${esc(g.name)}</span>${k ? c(k) : on ? `<span class="dots" title="${on} working">${"<i></i>".repeat(Math.min(5, on))}</span>` : ""}</a>`; }).join("")}<button class="link" data-do="newgroup">New group</button>
    <div class="foot">${S.demo ? `<label style="font-size:13px;color:#9DBFAF">Example data. See it as<select data-set="me" style="background:#14503F;border-color:#2B6350;color:#fff">${opts(Object.values(S.users).map(u => [u.id, u.name]), me)}</select></label><button class="link" style="margin-top:6px" data-do="demo">Make a friend clock in</button>` : ""}${off ? `<p style="color:var(--gold);padding:8px 10px">Not connected. Trying again.</p>` : ""}</div></nav>`,
  `<nav class="tabs" aria-label="Main"><a href="#/now" ${cur("now")}>Now</a><a href="#/groups" ${r[0] === "group" || r[0] === "groups" ? 'aria-current="page"' : ""}>Groups</a><a href="#/time" ${cur("time")}>Time</a><a href="#/alerts" ${cur("alerts")}>Alerts ${c(n)}</a><a href="#/ai" ${cur("ai")}>AI</a></nav>`];
}
P.groups = () => `<div class="top"><h1>Groups</h1><button class="btn" data-do="newgroup">New group</button></div><div class="list">${S.groups.map(g => { const m = S.messages.filter(m => m.g === g.id).pop(); return `<a href="#/group/${g.id}" style="text-decoration:none;color:inherit"><span class="row" style="gap:0">${g.members.slice(0, 3).map(m => face(m.id, 1)).join("")}</span><span class="grow"><b>${esc(g.name)}</b><span class="sub cut" style="display:block">${m ? esc(m.text) : "No messages yet"}</span></span></a>`; }).join("")}</div>${S.demo ? `<button class="btn quiet" style="margin-top:20px" data-do="demo">Make a friend clock in</button>` : ""}`;

let last = "";
function draw() {
  if (!S) return;
  if (WIDGET) { document.body.className = "solo"; $("#app").style.display = "block"; $("#app").innerHTML = widgetHtml("solo"); return; }
  const [p, id] = route(), page = P[p] ? p : "now", here = page + (id || ""), same = here === last, m0 = $("main"), log0 = $("#log");
  const keep = $$("#app input[id]").map(i => [i.id, i.value]), f = document.activeElement, fid = f && f.id, sel = fid && f.selectionStart, scroll = same && m0 ? m0.scrollTop : 0, pan = same && $(".panel") ? $(".panel").scrollTop : 0, bottom = !same || !log0 || log0.scrollHeight - log0.scrollTop - log0.clientHeight < 60, lt = log0 && log0.scrollTop;
  document.body.classList.toggle("ai", page === "ai"); const [side, tabs] = nav();
  $("#app").innerHTML = `${side}<main class="${page === "group" && grp(id) ? "room" : ""}">${P[page](id)}</main>${tabs}`;
  if (same) keep.forEach(([i, v]) => { const el = document.getElementById(i); if (el) el.value = v; });
  if (same && fid && $("#" + CSS.escape(fid))) { const el = $("#" + CSS.escape(fid)); el.focus({ preventScroll: true }); try { el.setSelectionRange(sel, sel); } catch { /* not a text field */ } }
  $("main").scrollTop = scroll; if ($(".panel")) $(".panel").scrollTop = pan; const log = $("#log"); if (log) log.scrollTop = bottom ? log.scrollHeight : lt;
  if (page === "time") charts(); widget(); last = here; const n = unread(); document.title = `${n ? `(${n}) ` : ""}Clocked In`;
  if (page === "group" && !document.hidden && unread(n => n.g === id && n.kind === "message")) act({ type: "read", ids: S.notifs.filter(n => !n.read && n.g === id && n.kind === "message").map(n => n.id) });
}
setInterval(() => { if (!S) return; [document, pip && pip.document].filter(Boolean).forEach(d => $$("[data-since]", d).forEach(e => e.textContent = clock(Date.now() - e.dataset.since))); const x = live(me), d = $("#daytotal"); if (d && x) d.textContent = fmt(CI.total(S, y => y.u === me, midnight(Date.now()), Date.now(), Date.now())); }, 1000);

/* ---------- dialogs ---------- */
const dlg = $("#dlg"), show = h => { dlg.innerHTML = h; dlg.showModal(); }, foot = b => `<div class="row" style="justify-content:flex-end"><button type="button" class="btn quiet" data-do="close">Cancel</button><button class="btn">${b}</button></div>`;
function dueField(v) { const now = Date.now(), iso = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }, days = [["today", "Today"], ["tomorrow", "Tomorrow"], ...["friday", "monday"].map(k => [k, k[0].toUpperCase() + k.slice(1)])]; return `<div><label>Due<input type="date" name="due" value="${v ? iso(v) : ""}"></label><div class="pick" style="margin-top:8px">${days.map(([k, n]) => `<button type="button" data-do="due" data-v="${iso(CI.parseDue(k, now))}">${n}</button>`).join("")}</div></div>`; }
const D = {
  newtask: g => show(`<form data-form="task" data-g="${g.id}"><h2>Give a task</h2><label>What needs doing<input type="text" name="title" maxlength="120" required autofocus placeholder="Send the deck to 10 investors"></label><div class="two"><label>Who<select name="who">${opts(g.members.map(m => [m.id, m.id === me ? "Me" : S.users[m.id].name]))}</select></label><label>Area<input type="text" name="area" maxlength="30" placeholder="Their role" list="areas"></label></div><datalist id="areas">${["Funding", "Marketing", "Design", "Product", "Sales", "Research"].map(a => `<option>${a}`).join("")}</datalist>${dueField()}<p class="sub">It lands in the group chat and they get a notification.</p>${foot("Give task")}</form>`),
  edit: t => show(`<form data-form="edit" data-id="${t.id}"><h2>${esc(t.title)}</h2>${dueField(t.due)}<div class="row" style="justify-content:space-between"><button type="button" class="plain" style="color:var(--late)" data-do="del" data-id="${t.id}">Delete task</button>${foot("Save due date")}</div></form>`),
  role: (g, u) => show(`<form data-form="role" data-g="${g.id}" data-u="${u}"><h2>${esc(S.users[u].name)}'s role</h2><label>What they work on<input type="text" name="role" maxlength="30" value="${esc(g.members.find(m => m.id === u).role)}" placeholder="Funding"></label>${foot("Save role")}</form>`),
  newgroup: () => show(`<form data-form="group"><h2>New group</h2><label>Name<input type="text" name="name" maxlength="40" required autofocus placeholder="Launch crew"></label><div><b>Who's in it</b><p class="sub">${Online.on ? "You get a link to invite anyone else. A group starts at 2 people." : "At least one other person. Roles are optional."}</p><div class="members" style="margin-top:8px">${Object.values(S.users).filter(u => u.id !== me).map(u => `<div><input type="checkbox" name="m" value="${u.id}" aria-label="Add ${esc(u.name)}">${face(u.id, 1)}<span class="grow">${esc(u.name)}</span><input type="text" name="r-${u.id}" maxlength="30" placeholder="Role" aria-label="Role for ${esc(u.name)}" style="width:150px"></div>`).join("")}</div></div>${foot("Create group")}</form>`),
  invite: g => show(`<form data-form="none"><h2>Invite to ${esc(g.name)}</h2><p>Anyone with this link can join and see the group's chat, tasks and time.</p>${invite(g)}<div class="row" style="justify-content:space-between"><button type="button" class="plain" style="color:var(--late)" data-do="leave" data-g="${g.id}">Leave group</button><button type="button" class="btn quiet" data-do="close">Close</button></div></form>`),
  leave: g => show(`<form data-form="leave" data-g="${g.id}"><h2>Leave ${esc(g.name)}?</h2><p>You won't see its chat or tasks any more. Your open tasks go back to whoever gave them, and the invite link changes.</p>${foot("Leave group")}</form>`),
  newchallenge: g => show(`<form data-form="challenge" data-g="${g.id}"><h2>Start a challenge</h2><label>Name<input type="text" name="title" maxlength="60" required autofocus placeholder="Launch week"></label><div class="two"><label>Hours each<input type="number" name="hours" min="1" max="500" value="20" required></label><label>Days<input type="number" name="days" min="1" max="90" value="7" required></label></div><p class="sub">Time clocked in ${esc(g.name)} counts, starting today.</p>${foot("Start challenge")}</form>`),
};

/* ---------- actions ---------- */
async function clockIn(a) { const x = await act({ type: "clockIn", ...a }); if (x && S.users[me].prefs.sound !== "off") sound("punch", S.users[me].prefs.volume * .7); return x; }
async function click(e) {
  const b = e.target.closest("[data-do]"); if (!b) return; const d = b.dataset, v = d.v, save = () => { store.set("ui", ui); draw(); };
  const go = {
    in: () => clockIn({ task: d.id }), out: () => act({ type: "clockOut" }), finish: () => act({ type: "finishTask", task: d.id }), reopen: () => act({ type: "reopenTask", task: d.id }),
    nudge: async () => { if (await act({ type: "nudge", who: d.u, g: d.g, task: d.id })) toast({ title: `${S.users[d.u].name} got a nudge`, cls: "info" }); },
    cat: () => { ui.cat = v; save(); }, see: () => { ui.see = v || null; save(); }, scope: () => { ui.scope = v; save(); }, week: () => { ui.week = Math.max(-10, Math.min(0, ui.week + +v)); draw(); },
    mute: () => act({ type: "prefs", set: { mute: d.g } }), phonetasks: () => { ui.phoneTasks = !ui.phoneTasks; draw(); },
    newtask: () => D.newtask(grp(d.g)), newgroup: D.newgroup, newchallenge: () => D.newchallenge(grp(d.g)), role: () => D.role(grp(d.g), d.u), edit: () => D.edit(S.tasks.find(t => t.id === d.id)), close: () => dlg.close(),
    due: () => { $("[name=due]", dlg).value = v; }, del: async () => { if (await act({ type: "deleteTask", task: d.id })) dlg.close(); },
    readall: () => act({ type: "read" }), notif: () => openNotif(S.notifs.find(n => n.id === d.id)), snd: async () => { await act({ type: "prefs", set: { sound: v } }); if (v !== "off") sound(v, S.users[me].prefs.volume); },
    perm: async () => { try { if (Online.on && !("PushManager" in window)) await Online.subscribe(); if (await Notification.requestPermission() === "granted" && Online.on) await Online.subscribe(); } catch (e) { toast({ title: e.message, cls: "bad" }); } draw(); },
    invite: () => D.invite(grp(d.g)), leave: () => { dlg.close(); D.leave(grp(d.g)); }, signout: () => Online.signOut(), copy: async () => { const i = b.parentElement.querySelector("input"); try { await navigator.clipboard.writeText(i.value); b.textContent = "Copied"; } catch { i.select(); } }, pro: () => act({ type: "setPro", on: !!v }), wg: () => { ui.wg = !ui.wg; save(); }, pop,
    demo: async () => { // plays a friend, so you can hear what the other side does
      const c = Object.keys(S.users).filter(k => k !== me), idle = c.filter(k => !live(k)), u = (idle.length ? idle : c)[Math.floor(Math.random() * (idle.length || c.length))], t = S.tasks.find(t => t.who === u && !t.done && !(live(u) && live(u).task === t.id)), g = S.groups.find(g => g.members.some(m => m.id === u));
      await act(t ? { type: "clockIn", task: t.id } : { type: "clockIn", title: ["Deep work", "Reading", "Revision", "Planning", "Emails"][Math.floor(Math.random() * 5)], g: g.id }, u);
    },
  }[d.do]; if (go) { e.preventDefault(); await go(); }
}
document.addEventListener("click", click);
dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
document.addEventListener("submit", async e => {
  const f = e.target, k = f.dataset.form; if (!k) return; e.preventDefault(); const v = new FormData(f), g = f.dataset.g; let ok;
  if (k === "in") { const i = $("#what"), w = i.value; i.value = ""; if (!await clockIn({ title: w, cat: ui.cat, g: ui.see && grp(ui.see) ? ui.see : null }) && $("#what")) { $("#what").value = w; $("#what").focus(); } return; }
  if (k === "say") { const i = $("input", f), w = i.value; if (!w.trim()) return; i.value = ""; if (!await act({ type: "say", g, text: w })) document.getElementById(i.id).value = w; return; }
  if (k === "task") ok = await act({ type: "addTask", g, title: v.get("title"), who: v.get("who"), area: v.get("area"), due: v.get("due") });
  if (k === "leave") { ok = await act({ type: "leaveGroup", g }); if (ok) location.hash = "#/now"; }
  if (k === "edit") ok = await act({ type: "setDue", task: f.dataset.id, due: v.get("due") });
  if (k === "role") ok = await act({ type: "setRole", g, who: f.dataset.u, role: v.get("role") });
  if (k === "challenge") ok = await act({ type: "addChallenge", g, title: v.get("title"), hours: +v.get("hours"), days: +v.get("days") });
  if (k === "group") { const m = v.getAll("m"); ok = await act({ type: "addGroup", name: v.get("name"), members: m, roles: Object.fromEntries(m.map(u => [u, v.get("r-" + u)])) }); if (ok) location.hash = `#/group/${ok.id}`; }
  if (ok) dlg.close();
});
document.addEventListener("change", e => {
  const d = e.target.dataset, v = e.target.value, p = S && S.users[me].prefs, q = x => act({ type: "prefs", set: { quiet: { ...p.quiet, ...x } } }), set = x => act({ type: "prefs", set: x });
  ({ me: () => switchTo(v), volume: async () => { await set({ volume: +v }); if (p.sound !== "off") sound(p.sound, +v); }, quiet: () => q({ on: e.target.checked }), qfrom: () => q({ from: v }), qto: () => q({ to: v }), kind: () => set({ kinds: { [d.k]: e.target.checked } }), goal: () => set({ goal: +v }) }[d.set] || (() => {}))();
});
// drag the widget
document.addEventListener("pointerdown", e => {
  const g = e.target.closest("[data-drag]"); if (!g || e.target.closest("button")) return; const w = $("#widget"), r = w.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top; e.preventDefault();
  const mv = m => { ui.wpos = [(m.clientX - dx) / innerWidth, (m.clientY - dy) / innerHeight]; place(w); }, up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); store.set("ui", ui); };
  addEventListener("pointermove", mv); addEventListener("pointerup", up); addEventListener("pointercancel", up);
});
// chart tooltips
document.addEventListener("pointermove", e => { const t = e.target.closest && e.target.closest("[data-tip]"), tip = $("#tip"); tip.hidden = !t; if (!t) return; tip.textContent = t.dataset.tip; const w = tip.offsetWidth, h = tip.offsetHeight; tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, e.clientX + 14)) + "px"; tip.style.top = (e.clientY - h - 12 < 8 ? e.clientY + 18 : e.clientY - h - 12) + "px"; });
addEventListener("hashchange", () => { ui.phoneTasks = false; $("#tip").hidden = true; draw(); });
let rs; addEventListener("resize", () => { clearTimeout(rs); rs = setTimeout(() => { if (route()[0] === "time") charts(); const w = $("#widget"); if (w) place(w); }, 120); });

