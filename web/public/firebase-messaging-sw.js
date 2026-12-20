/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/11.1.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.1.0/firebase-messaging-compat.js');

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

firebase.initializeApp({
  apiKey: 'AIzaSyDU-w0IT2C5ucG28EQGVWJffjlsm23agpo',
  authDomain: 'marketingtool-9b258.firebaseapp.com',
  projectId: 'marketingtool-9b258',
  storageBucket: 'marketingtool-9b258.firebasestorage.app',
  messagingSenderId: '685301782628',
  appId: '1:685301782628:web:e11ea3f6e7b2c63ccee771',
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  // If payload already carries a top-level `notification` object, Firebase SW SDK
  // already displayed it automatically before invoking onBackgroundMessage.
  if (payload.notification) return;

  const data = payload.data || {};
  const title = data.title || 'TeleHub - Tin nhắn mới';
  const body = data.body || 'Bạn có tin nhắn mới trên Telegram';
  const convId = data.conversationId || '';
  const tag = data.tag || convId || 'telehub-msg';

  return self.registration.showNotification(title, {
    body,
    icon: '/icon-192.png?v=2',
    badge: '/icon-192.png?v=2',
    tag,
    renotify: true,
    vibrate: [120, 60, 120],
    data: {
      conversationId: convId,
      url: convId ? `/inbox?conv=${encodeURIComponent(convId)}` : '/inbox',
    },
  });
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const convId = data.conversationId || data.FCM_MSG?.data?.conversationId || '';
  const targetUrl = convId ? `/inbox?conv=${encodeURIComponent(convId)}` : '/inbox';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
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
