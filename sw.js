const C = "fahrplan-v3";
self.addEventListener("install", e => {
  e.waitUntil(caches.open(C)
    .then(c => c.addAll(["/", "/index.html", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"]))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  if (new URL(e.request.url).pathname.startsWith("/api/")) return;
  e.respondWith(caches.match(e.request).then(hit => {
    const net = fetch(e.request).then(r => {
      if (r.ok) { const cl = r.clone(); caches.open(C).then(c => c.put(e.request, cl)); }
      return r;
    }).catch(() => hit);
    return hit || net;
  }));
});

self.addEventListener("push", e => {
  let d = { title: "🇩🇪 B1 Fahrplan", body: "Dein Tagescheck wartet! 🔁", url: "/" };
  try { d = Object.assign(d, e.data.json()); } catch (err) {}
  const actions = (d.o || []).slice(0, 2).map(x => ({ action: "ans:" + x, title: x }));
  e.waitUntil(self.registration.showNotification(d.title, {
    body: d.body, icon: "/icon-192.png", badge: "/icon-192.png",
    data: { url: d.url, a: d.a }, actions
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const data = e.notification.data || {};
  if (e.action && e.action.indexOf("ans:") === 0) {
    const pick = e.action.slice(4), good = pick === data.a;
    e.waitUntil(self.registration.showNotification(good ? "✅ Richtig!" : "❌ Falsch", {
      body: good ? "Stark! Die nächste Frage kommt später. 🔁" : "Richtig wäre: " + data.a,
      icon: "/icon-192.png", badge: "/icon-192.png", data: { url: "/" }
    }));
    return;
  }
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(ws => {
    for (const w of ws) { if ("focus" in w) return w.focus(); }
    return clients.openWindow(data.url || "/");
  }));
});
