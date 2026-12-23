// Talks to the online version: sign in, actions, live updates, push. Unused when config.js is null.
const Online = (() => {
  const C = window.CI_ONLINE, tz = Intl.DateTimeFormat().resolvedOptions().timeZone, wait = ms => new Promise(r => setTimeout(r, ms));
  let ses = C && store.get("session"), ws = null, beat = null, again = 0, onState = () => {}, seq = 0, shown = 0, refreshing = null, dead = true;
  const head = t => ({ apikey: C.key, "content-type": "application/json", authorization: `Bearer ${t || C.key}` });
  const keep = r => { ses = r ? { a: r.access_token, r: r.refresh_token, until: Date.now() + (r.expires_in || 3600) * 1000, id: r.user.id } : null; store.set("session", ses); };
  async function auth(path, body, t) {
    let r; try { r = await fetch(`${C.url}/auth/v1/${path}`, { method: "POST", headers: head(t), body: JSON.stringify(body) }); } catch { throw new Error("Can't reach Clocked In. Check your internet."); }
    const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error({ invalid_credentials: "That email and password don't match.", user_already_exists: "You already have an account. Sign in instead.", email_not_confirmed: "Open the link in your email first, then sign in.", weak_password: "Pick a longer password.", over_email_send_rate_limit: "Too many emails sent. Try again in an hour." }[j.error_code] || j.msg || j.error_description || "That didn't work. Try again."), { status: r.status }); return j;
  }
  // Two tabs can't both use the same refresh key, so one does it and the other picks up the result.
  const renew = () => refreshing ||= (async () => {
    const job = async () => { const s = store.get("session"); if (s && s.until - Date.now() > 60e3) { ses = s; return; } try { keep(await auth("token?grant_type=refresh_token", { refresh_token: ses.r })); } catch (e) { if (e.status >= 400 && e.status < 500 && e.status !== 429) signedOut(); throw e; } };
    try { navigator.locks ? await navigator.locks.request("ci2-session", job) : await job(); } finally { refreshing = null; }
  })();
  async function api(body, retry = true) {
    if (!ses) throw new Error("Please sign in again."); if (ses.until - Date.now() < 60e3) await renew();
    const n = ++seq; let r; try { r = await fetch(`${C.url}/functions/v1/api`, { method: "POST", headers: head(ses.a), body: JSON.stringify({ tz, ...body }) }); } catch { offline(true); throw new Error("Can't reach Clocked In. Check your internet."); }
    const j = await r.json().catch(() => ({})); offline(false);
    if (r.status === 401) { if (retry) { ses.until = 0; store.set("session", ses); await renew(); return api(body, false); } signedOut(); }
    if (!r.ok) throw Object.assign(new Error(j.error || "Something broke on our side. Try again."), { status: r.status });
    if (j.state && n > shown) { shown = n; onState(j.state); } return j; // a slow old answer never overwrites a newer one
  }
  const refresh = () => api({ op: "view" }).catch(() => {});
  function listen() {
    if (!C.live || ws || !ses) return; const topic = `realtime:u:${ses.id}`; let ref = 0, s; const put = (event, payload, t = topic) => s.readyState === 1 && s.send(JSON.stringify({ topic: t, event, payload, ref: String(++ref), join_ref: "1" }));
    s = ws = new WebSocket(`${C.url.replace(/^http/, "ws")}/realtime/v1/websocket?apikey=${encodeURIComponent(C.key)}&vsn=1.0.0`);
    s.onopen = () => { put("phx_join", { config: { broadcast: { ack: false, self: false }, presence: { key: "" }, private: true }, access_token: ses.a }); let tok = ses.a; beat = setInterval(() => { put("heartbeat", {}, "phoenix"); if (ses && ses.a !== tok) put("access_token", { access_token: tok = ses.a }); }, 25e3); };
    s.onmessage = e => { const m = JSON.parse(e.data); if (m.topic !== topic) return; if (m.event === "phx_reply" && m.payload.status === "ok") { dead = false; again = 0; refresh(); } if (m.event === "broadcast") refresh(); if (m.event === "phx_error" || m.event === "phx_close") s.close(); };
    s.onclose = () => { clearInterval(beat); dead = true; if (ws === s) ws = null; if (ses) setTimeout(listen, Math.min(60e3, 1000 * 2 ** again++)); };
  }
  function signedOut() { keep(null); if (ws) ws.close(); S = null; seen = null; gate("in"); }
  const code = () => (/^#\/join\/(\w+)/.exec(location.hash) || [])[1];
  const invited = () => { if (!C || !code()) return false; store.set("join", code()); history.replaceState(null, "", location.pathname + location.search); return true; };
  const join = async () => { const j = store.get("join"); if (!j) return; store.set("join", null); const g = await act({ type: "joinGroup", code: j }); if (g) location.hash = `#/group/${g.id}`; };
  invited(); addEventListener("hashchange", () => { if (invited()) S ? join() : gate("up"); });

  // The email link comes back with keys in the address. Drop them and let the person sign in normally.
  // Sign in with Apple. We send a scrambled one-time code along and keep the original here, so only this browser can finish the sign-in.
  const HOME = location.origin + location.pathname, b64 = a => btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  let appleName = "", hasApple = window.CI_NATIVE ? true : null; // the button only shows once Apple is switched on in Supabase
  const askApple = async () => { if (hasApple == null && C.webApple === false) hasApple = false; if (hasApple == null) try { const r = await fetch(`${C.url}/auth/v1/settings`, { headers: { apikey: C.key } }); if (r.ok) hasApple = !!(await r.json()).external.apple; } catch { /* asked again on the next screen */ } return hasApple; };
  async function apple() {
    if (window.CI_NATIVE) { // Apple's own sheet, no web page
      let r; try { r = await native("apple"); } catch (e) { throw new Error(/cancelled/.test(e.message || e) ? "Apple sign-in was cancelled." : "Apple sign-in didn't work. Check you're signed in to Apple on this device, then try again."); }
      try { keep(await auth("token?grant_type=id_token", { provider: "apple", id_token: r.token, nonce: r.nonce })); } catch (e) { throw new Error(/not enabled|audience|provider/i.test(e.message) ? "Apple sign-in isn't switched on for Clocked In yet. Use your email for now." : e.message); }
      appleName = r.name || ""; return enter();
    }
    const v = b64(crypto.getRandomValues(new Uint8Array(48))), c = b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))));
    store.set("apple", { v, t: Date.now() }); location.href = `${C.url}/auth/v1/authorize?${new URLSearchParams({ provider: "apple", redirect_to: HOME, code_challenge: c, code_challenge_method: "s256" })}`;
  }
  const came = C ? new URLSearchParams(location.search) : new URLSearchParams(), waiting = C && store.get("apple"), fromApple = !!waiting && Date.now() - waiting.t < 15 * MIN && (came.has("code") || came.has("error"));
  if (came.has("code") || came.has("error")) { store.set("apple", null); history.replaceState(null, "", location.pathname + (fromApple ? "" : location.hash)); }
  async function appleBack() { // true when it signed the person in, otherwise what to tell them
    const why = came.get("error"); if (why) return /cancel|denied/i.test(why + came.get("error_description")) ? "Apple sign-in was cancelled." : "Apple sign-in didn't work. Try again, or use your email.";
    try { keep(await auth("token?grant_type=pkce", { auth_code: came.get("code"), code_verifier: waiting.v })); return true; } catch (e) { return e.status ? "Apple sign-in didn't finish. Try again." : e.message; }
  }

  let note = ""; if (C && /[#&](access_token|error_description)=/.test(location.hash)) { note = /access_token=/.test(location.hash) ? "Email confirmed. Sign in to start." : "That email link has expired. Sign in, or make the account again."; history.replaceState(null, "", location.pathname + location.search); }

  async function enter() {
    onState = s => { me = s.me; take(s); };
    try { await api({ op: "view" }); } catch (e) { if (e.status === 409) return gate("name"); if (!ses) return; if (!S) { gate("wait", e.message); await wait(4000); return enter(); } }
    await join();
    listen(); if (typeof Notification !== "undefined" && Notification.permission === "granted") subscribe().catch(() => {});
  }
  function gate(kind, msg = "") {
    const inv = store.get("join") ? `<p class="invited">You've been invited to a group. ${kind === "name" ? "One last step." : "Sign in or make an account to join it."}</p>` : "", up = kind === "up";
    document.body.className = ""; applyLook(); $("#toasts").innerHTML = ""; document.title = "Clocked In"; if (pip) pip.close(); const w = $("#widget"); if (w) w.remove(); if (dlg.open) dlg.close(); // nothing of the last person stays on screen
    const form = kind === "in" || up; $("#app").innerHTML = `<main class="gate"><div class="card box">${LOGO}<h1>${kind === "name" ? "What should friends call you?" : kind === "wait" ? (msg.startsWith("Signing") ? "One moment" : "Can't connect yet") : up ? "Make your account" : "Welcome back"}</h1>${inv}${kind === "wait" ? `<p>${esc(msg)}${msg.startsWith("Signing") ? "" : " Trying again."}</p>` : kind === "name" ? `<form data-gate="name"><label>Your name<input type="text" name="name" maxlength="30" required autofocus autocomplete="given-name" value="${esc(appleName)}"></label><button class="btn">Start</button><p class="bad" role="alert"></p></form>`
      : `<div class="withapple" ${hasApple ? "" : "hidden"}><button class="btn apple" data-apple><svg viewBox="0 0 384 512" aria-hidden="true"><path fill="currentColor" d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z"/></svg>Continue with Apple</button><div class="or">or use your email</div></div><form data-gate="${kind}"><label>Email<input type="email" name="email" required autofocus autocomplete="email"></label><label>Password<input type="password" name="password" required minlength="8" autocomplete="${up ? "new-password" : "current-password"}"></label><button class="btn">${up ? "Make account" : "Sign in"}</button><p class="bad" role="alert">${esc(msg)}</p></form><button class="plain" data-gate-go="${up ? "in" : "up"}">${up ? "I already have an account" : "Make an account"}</button>`}</div></main>`;
    if (form && hasApple == null) askApple().then(y => { const a = $(".withapple"); if (a) a.hidden = !y; });
  }
  document.addEventListener("click", async e => { const b = e.target.closest("[data-apple]"); if (!b) return; b.disabled = true; try { await apple(); } catch (x) { b.disabled = false; const p = $(".gate .bad"); if (p) p.textContent = window.CI_NATIVE ? x.message : "Apple sign-in needs a secure (https) page."; } });
  addEventListener("pageshow", e => { const b = $("[data-apple]"); if (e.persisted && b) b.disabled = false; }); // came back with the Back button
  document.addEventListener("click", e => { const b = e.target.closest("[data-gate-go]"); if (b) gate(b.dataset.gateGo); });
  document.addEventListener("submit", async e => {
    const f = e.target, k = f.dataset.gate; if (!k) return; e.preventDefault(); const v = new FormData(f), b = $("button", f), err = $(".bad", f); b.disabled = true; err.textContent = "";
    try {
      if (k === "name") { onState = s => { me = s.me; }; await api({ op: "profile", name: v.get("name") }); }
      else { const j = await auth(k === "up" ? "signup" : "token?grant_type=password", { email: v.get("email"), password: v.get("password") }); if (!j.access_token) return gate("in", "Open the link we emailed you, then sign in here."); keep(j); }
      await enter();
    } catch (x) { err.textContent = x.message; } finally { b.disabled = false; }
  });

  async function subscribe() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("On iPhone, add Clocked In to your Home Screen first, then open it from there.");
    const reg = await navigator.serviceWorker.register("sw.js"); await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) { const { key } = await api({ op: "pushKey" }); sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0)) }); }
    await api({ op: "subscribe", sub: sub.toJSON() }); return true;
  }
  async function signOut() {
    try { const reg = await navigator.serviceWorker?.getRegistration(), sub = reg && await reg.pushManager.getSubscription(); if (sub) { await api({ op: "unsubscribe", endpoint: sub.endpoint }); await sub.unsubscribe(); } } catch { /* sign out anyway */ }
    auth("logout?scope=local", {}, ses && ses.a).catch(() => {}); signedOut();
  }
  return { on: !!C, async start() {
    addEventListener("visibilitychange", () => { if (!document.hidden && ses && S) refresh(); });
    addEventListener("storage", e => { if (e.key === "ci2_session") { const s = store.get("session"); if (!s) location.reload(); else ses = s; } });
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", e => { if (e.data && /^#\/[\w/]+$/.test(e.data.go || "")) location.hash = e.data.go; });
    setInterval(() => { if (S && ses && !document.hidden && (!C.live || dead || Math.random() < .1)) refresh(); }, C.every || 15e3); // back-up for when live updates drop
    if (fromApple) { gate("wait", "Signing you in with Apple."); const r = await appleBack(); if (r !== true && !ses) return gate("in", r); }
    return ses ? enter() : gate(!note && store.get("join") ? "up" : "in", note);
  }, act: async action => (await api({ op: "act", action })).result, subscribe, signOut };
})();
