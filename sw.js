/* CareMate service worker: lets reminders show as real phone notifications (Android Chrome needs this). */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
/* Reminders sent by the server while CareMate is closed (Web Push). If the app is open and visible it already rings itself. */
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) { if (list[i].visibilityState === 'visible') return; }
    return self.registration.showNotification(d.title || 'CareMate', {
      body: d.body || 'You have a reminder.', icon: 'logo-small.png', badge: 'logo-small.png', tag: d.tag || 'caremate',
      renotify: true, vibrate: [300, 150, 300, 150, 300], data: { url: d.url || 'profile.html' }
    });
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || 'index.html';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) { if ('focus' in list[i]) return list[i].focus(); }
    return self.clients.openWindow(url);
  }));
});
