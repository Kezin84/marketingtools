/* eslint-disable no-undef */
// KHÔNG import firebase-messaging ở đây: SDK của Firebase bỏ qua showNotification khi app đang mở,
// iOS coi đó là "silent push" và thu hồi quyền nhận sau vài lần. getToken() ở trang web vẫn chạy bình thường.
const UA = self.navigator.userAgent || '';
const IS_APPLE_WEBKIT =
  /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && !/Chrome|Chromium|Firefox|Edg/.test(UA));

const PLATFORMS = {
  telegram: 'Telegram',
  facebook: 'Facebook',
  zalo: 'Zalo',
  instagram: 'Instagram',
  threads: 'Threads',
  whatsapp: 'WhatsApp',
};
const APP_ICON = '/icon-192.png?v=3';
/** Ảnh tải chậm hơn mức này thì hiện thông báo không kèm ảnh, đừng bắt người dùng chờ */
const IMAGE_WAIT_MS = 4000;
/** Dòng đậm dài hơn mức này thì điện thoại cắt mất tên nick */
const SHORT_TITLE = 30;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

/** Chỉ mở đường dẫn trong chính SUPER SONAI */
const ownPath = (url) => (/^\/(?![/\\])/.test(url || '') ? url : '');

/** Worker cũ chưa ghi nền tảng: đoán theo trang mở ra khi bấm */
function platformOf(data) {
  if (data.platform) return PLATFORMS[data.platform] ? data.platform : '';
  const url = data.url || '';
  const chat = /^\/(zalo|instagram|threads|whatsapp)\/chat\?.*\bchat=/.exec(url);
  if (chat) return chat[1];
  if (/^\/facebook(\/(messages|comments))?\?/.test(url)) return 'facebook';
  return data.conversationId && (!url || /^\/inbox/.test(url)) ? 'telegram' : '';
}

async function getImage(url) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), IMAGE_WAIT_MS);
  try {
    const res = await fetch(url, { signal: stop.signal });
    return res.ok ? await res.blob() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function toDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return `data:${blob.type};base64,${btoa(text)}`;
}

/** Ảnh khách hình tròn, góc dưới là logo nền tảng. Không vẽ được thì trả về rỗng */
async function drawFace(ticket, platform) {
  try {
    const [face, logo] = await Promise.all([
      getImage(`/api/push/face?t=${ticket}`),
      getImage(`/push/${platform}.png`),
    ]);
    if (!face || !logo) return '';
    const [photo, mark] = await Promise.all([createImageBitmap(face), createImageBitmap(logo)]);
    const canvas = new OffscreenCanvas(192, 192);
    const g = canvas.getContext('2d');
    const side = Math.min(photo.width, photo.height);
    g.save();
    g.beginPath();
    g.arc(90, 90, 90, 0, Math.PI * 2);
    g.clip();
    g.drawImage(
      photo,
      (photo.width - side) / 2,
      (photo.height - side) / 2,
      side,
      side,
      0,
      0,
      180,
      180
    );
    g.restore();
    // Khoét một viền trong suốt quanh logo cho tách khỏi ảnh
    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.arc(152, 152, 47, 0, Math.PI * 2);
    g.fill();
    g.globalCompositeOperation = 'source-over';
    g.drawImage(mark, 114, 114, 76, 76);
    return await toDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
  } catch {
    return '';
  }
}

/** Khách nhắn tiếp khi thông báo trước còn đó: cộng dồn số tin */
async function countOf(tag) {
  try {
    const [old] = await self.registration.getNotifications({ tag });
    return old ? (old.data?.count ?? 1) + 1 : 1;
  } catch {
    return 1;
  }
}

async function showPush(payload) {
  // Trình duyệt khác Safari: app đang mở thì để popup trong app lo, tránh báo 2 lần
  if (!IS_APPLE_WEBKIT) {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (windows.some((c) => c.visibilityState === 'visible')) return;
  }

  const data = payload.data || {};
  const notif = payload.notification || {};
  const convId = data.conversationId || '';
  const platform = platformOf(data);
  const tag = data.tag || convId || 'telehub-msg';
  const ticket = data.ticket ? encodeURIComponent(data.ticket) : '';
  const isCall = Boolean(data.call);
  // Có người gọi không tính là một tin, tin cuộc gọi nhỡ tới sau mới tính
  const count = isCall ? 0 : platform ? await countOf(tag) : 1;
  const many = count > 1 ? ` (${count} tin)` : '';

  let title = `${data.title || notif.title || 'SUPER SONAI - Tin nhắn mới'}${many}`;
  let body = data.body || notif.body || 'Bạn có tin nhắn mới';
  if (data.head) {
    title = `${data.head}${many}${data.nick ? ` · ${data.nick}` : ''}`;
  }
  if (IS_APPLE_WEBKIT) {
    // iPhone chỉ cho đổi chữ, nên tên nền tảng phải nằm trong chữ
    if (platform) title = `${PLATFORMS[platform]} · ${data.head ? `${data.head}${many}` : title}`;
    if (data.head && data.nick) body += `\nNick: ${data.nick}`;
  } else if (platform && data.nick && title.length > SHORT_TITLE) {
    body += `\n${PLATFORMS[platform]}, nick ${data.nick}`;
  }

  const options = {
    body,
    icon: platform ? `/push/${platform}.png` : APP_ICON,
    badge: `/push/${platform || 'app'}-bar.png`,
    tag,
    renotify: true,
    silent: false,
    requireInteraction: isCall,
    vibrate: isCall ? [600, 300, 600, 300, 600, 300, 600] : [120, 60, 120],
    data: {
      conversationId: convId,
      url: ownPath(data.url) || (convId ? `/inbox?conv=${encodeURIComponent(convId)}` : '/inbox'),
      ticket,
      platform,
      count,
      isCall,
    },
  };
  if (ticket && platform && !IS_APPLE_WEBKIT) {
    options.actions = isCall
      ? [{ action: 'reply', title: 'Mở để nghe' }]
      : [
          { action: 'reply', title: 'Trả lời' },
          { action: 'seen', title: 'Đã xem' },
        ];
    const photoUrl = `/api/push/photo?t=${ticket}`;
    const [face, photo] = await Promise.all([
      data.face ? drawFace(ticket, platform) : '',
      data.photo ? getImage(photoUrl) : null,
    ]);
    if (face) options.icon = face;
    // Trình duyệt lấy lại từ bộ nhớ đệm, không tải lần hai
    if (photo) options.image = photoUrl;
  }
  await self.registration.showNotification(title, options);
}

/** Khách nhắn dồn thì xếp hàng, không để tin trước tải ảnh lâu rồi hiện đè lên tin sau */
let line = Promise.resolve();

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data?.json() || {};
  } catch {
    // Gói lỗi vẫn phải hiện thông báo mặc định
  }
  const shown = line.then(() => showPush(payload));
  line = shown.catch(() => undefined);
  event.waitUntil(shown);
});

async function markSeen(notification) {
  const data = notification.data || {};
  try {
    const res = await fetch(`/api/push/seen?t=${data.ticket}`, { method: 'POST' });
    if (res.ok) return;
  } catch {
    // Mất mạng thì báo ở dưới
  }
  await self.registration.showNotification('Chưa đánh dấu đã xem được', {
    body: `${notification.title}\nBấm vào để mở cuộc trò chuyện.`,
    icon: data.platform ? `/push/${data.platform}.png` : APP_ICON,
    badge: `/push/${data.platform || 'app'}-bar.png`,
    tag: notification.tag,
    silent: true,
    data: { ...data, count: 0 },
  });
}

async function openApp(data) {
  const convId = data.conversationId || data.FCM_MSG?.data?.conversationId || '';
  // Telegram có đường mở riêng, chọn được cuộc trò chuyện mà không phải tải lại trang
  const ownUrl = /^\/inbox(\?|$)/.test(data.url || '') ? '' : ownPath(data.url);
  const targetUrl = ownUrl || (convId ? `/inbox?conv=${encodeURIComponent(convId)}` : '/inbox');
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) {
    if (!('focus' in client)) continue;
    if (ownUrl) {
      client.postMessage({ type: 'OPEN_URL', url: ownUrl });
      return client.focus();
    }
    client.postMessage({ type: 'OPEN_CONVERSATION', conversationId: convId });
    if ('navigate' in client && !client.url.includes('/inbox')) {
      const navigated = await client.navigate(targetUrl);
      return navigated?.focus() || client.focus();
    }
    return client.focus();
  }
  return self.clients.openWindow ? self.clients.openWindow(targetUrl) : undefined;
}

self.addEventListener('notificationclick', (event) => {
  const { notification } = event;
  notification.close();
  event.waitUntil(
    event.action === 'seen' ? markSeen(notification) : openApp(notification.data || {})
  );
});
