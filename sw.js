// Shows notifications while Clocked In is closed. The sound is the device's own: browsers don't allow custom ones here.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("push", e => e.waitUntil((async () => {
  let n = {}; try { n = e.data.json(); } catch { /* empty push */ }
  const open = await self.clients.matchAll({ type: "window" }); if (open.some(c => c.visibilityState === "visible" && c.focused)) return; // the open app rings by itself
  await self.registration.showNotification(n.title || "Clocked In", { body: n.body || "", tag: n.id, icon: "assets/icon-512.png", silent: !!n.silent, data: { g: n.g } });
})()));
self.addEventListener("notificationclick", e => { e.notification.close(); const to = e.notification.data && e.notification.data.g ? `#/group/${e.notification.data.g}` : "#/alerts";
  e.waitUntil((async () => { const c = (await self.clients.matchAll({ type: "window" }))[0]; if (c) { await c.focus(); c.postMessage({ go: to }); } else await self.clients.openWindow("./" + to); })()); });
