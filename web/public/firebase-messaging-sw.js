/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/11.1.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.1.0/firebase-messaging-compat.js');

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
  const title = payload.notification?.title || payload.data?.title || 'TeleHub - Tin nhắn mới';
  const body = payload.notification?.body || payload.data?.body || 'Bạn có tin nhắn mới trên Telegram';
  const convId = payload.data?.conversationId || '';

  self.registration.showNotification(title, {
    body,
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    tag: convId || 'telehub-msg',
    data: { conversationId: convId },
  });
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const convId = event.notification.data?.conversationId;
  const targetUrl = convId ? `/inbox?conv=${encodeURIComponent(convId)}` : '/inbox';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.postMessage({ type: 'OPEN_CONVERSATION', conversationId: convId });
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
