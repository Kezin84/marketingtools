/* eslint-disable no-undef */
// KHÔNG import firebase-messaging ở đây: SDK của Firebase bỏ qua showNotification khi app đang mở,
// iOS coi đó là "silent push" và thu hồi quyền nhận sau vài lần. getToken() ở trang web vẫn chạy bình thường.
const UA = self.navigator.userAgent || '';
const IS_APPLE_WEBKIT =
  /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && !/Chrome|Chromium|Firefox|Edg/.test(UA));

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

async function handlePush(event) {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    // Payload lỗi vẫn phải hiện thông báo mặc định bên dưới
  }

  // Trình duyệt khác Safari: app đang mở thì để popup trong app lo, tránh báo 2 lần
  if (!IS_APPLE_WEBKIT) {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (windows.some((c) => c.visibilityState === 'visible')) return;
  }

  const data = payload.data || {};
  const notif = payload.notification || {};
  const convId = data.conversationId || '';
  await self.registration.showNotification(data.title || notif.title || 'SUPER SONAI - Tin nhắn mới', {
    body: data.body || notif.body || 'Bạn có tin nhắn mới trên Telegram',
    icon: '/icon-192.png?v=3',
    badge: '/icon-192.png?v=3',
    tag: data.tag || convId || 'telehub-msg',
    renotify: true,
    silent: false,
    vibrate: [120, 60, 120],
    data: {
      conversationId: convId,
      url: data.url || (convId ? `/inbox?conv=${encodeURIComponent(convId)}` : '/inbox'),
    },
  });
}

self.addEventListener('push', (event) => {
  event.waitUntil(handlePush(event));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const convId = data.conversationId || data.FCM_MSG?.data?.conversationId || '';
  // Chỉ mở đường dẫn trong chính SUPER SONAI
  const ownUrl = /^\/(facebook(\/(comments|messages|posts|stories))?|(zalo|instagram|threads|whatsapp)\/chat)\?/.test(data.url || '') ? data.url : '';
  const targetUrl = ownUrl || (convId ? `/inbox?conv=${encodeURIComponent(convId)}` : '/inbox');

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          if (ownUrl) {
            client.postMessage({ type: 'OPEN_URL', url: ownUrl });
            return client.focus();
          }
          client.postMessage({ type: 'OPEN_CONVERSATION', conversationId: convId });
          if ('navigate' in client && !client.url.includes('/inbox')) {
            return client.navigate(targetUrl).then((navigated) => navigated?.focus() || client.focus());
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
