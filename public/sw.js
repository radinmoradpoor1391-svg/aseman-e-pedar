/* ============================================================
   آسمان پدر — Service Worker
   Delivers Web Push notifications to the admin even when no
   tab of this site is open, and opens the moderation panel on
   notification click.
   ============================================================ */

'use strict';

self.addEventListener('push', (event) => {
  let data = {};
  try {
    if (event.data) data = event.data.json() || {};
  } catch {
    try { data = { body: event.data.text() }; } catch { data = {}; }
  }

  const title = typeof data.title === 'string' && data.title ? data.title : 'پیام جدید در آسمان پدر';
  const body = typeof data.body === 'string' ? data.body : '';
  const tag = typeof data.tag === 'string' && data.tag ? data.tag : 'aseman-push';
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/admin';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      icon: '/favicon.png',
      badge: '/favicon.png',
      dir: 'rtl',
      lang: 'fa',
      data: { url, id: data.id },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/admin';

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });

    // prefer an already-open admin tab so the click never duplicates it
    for (const client of windows) {
      if (client.url.includes('/admin')) {
        await client.focus();
        if ('navigate' in client) {
          try { await client.navigate(target); } catch { /* same URL is fine */ }
        }
        return;
      }
    }
    // otherwise open the moderation panel (new messages list)
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
