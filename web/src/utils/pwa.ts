import { computed, ref } from 'vue';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const deferredInstallPrompt = ref<BeforeInstallPromptEvent | null>(null);
const pwaInstalled = ref(false);
const notificationPermission = ref<NotificationPermission | 'unsupported'>(
  typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
);

let initialized = false;
let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export function detectIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const mediaStandalone = window.matchMedia?.('(display-mode: standalone)')?.matches;
  const iosStandalone = Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  return Boolean(mediaStandalone || iosStandalone);
}

export function detectIsIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isAppleTouch = /iPad|iPhone|iPod/.test(ua);
  const isIpadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return isAppleTouch || isIpadOs;
}

/** Safari (Mac) + mọi trình duyệt trên iPhone/iPad: Service Worker luôn tự hiện thông báo push. */
export function detectIsAppleWebKit(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return detectIsIos() || (/Macintosh/.test(ua) && !/Chrome|Chromium|Firefox|Edg/.test(ua));
}

export function detectIsAndroid(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

export function refreshNotificationPermission(): void {
  if (typeof window !== 'undefined' && 'Notification' in window) {
    notificationPermission.value = Notification.permission;
  } else {
    notificationPermission.value = 'unsupported';
  }
}

export function registerAppServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null);
  }
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/firebase-messaging-sw.js', { scope: '/' })
      .catch((err) => {
        console.warn('[PWA] Service Worker registration skipped:', err);
        swRegistrationPromise = null;
        return null;
      });
  }
  return swRegistrationPromise;
}

export function initPwaListeners(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  pwaInstalled.value = detectIsStandalone();
  refreshNotificationPermission();

  window.addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    deferredInstallPrompt.value = ev as BeforeInstallPromptEvent;
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt.value = null;
    pwaInstalled.value = true;
  });

  // Register Service Worker early so Chrome/Safari recognize the app as an installable PWA
  void registerAppServiceWorker();
}

export async function promptPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredInstallPrompt.value) return 'unavailable';
  const promptEv = deferredInstallPrompt.value;
  await promptEv.prompt();
  const choice = await promptEv.userChoice;
  if (choice.outcome === 'accepted') {
    deferredInstallPrompt.value = null;
    pwaInstalled.value = true;
  }
  return choice.outcome;
}

export async function syncAppBadge(unreadCount: number): Promise<void> {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & {
    setAppBadge?: (count?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  try {
    if (unreadCount > 0 && typeof nav.setAppBadge === 'function') {
      await nav.setAppBadge(unreadCount);
    } else if (unreadCount <= 0 && typeof nav.clearAppBadge === 'function') {
      await nav.clearAppBadge();
    }
  } catch {
    // Ignore unsupported badge contexts (e.g. non-installed desktop tabs)
  }
}

/**
 * Safely display a system notification across Desktop Chrome/Edge/Safari,
 * Android Chrome PWA, and iOS 16.4+ Home Screen PWA.
 * Mobile browsers throw `TypeError: Illegal constructor` on `new Notification()`,
 * so we prefer `ServiceWorkerRegistration.showNotification()`.
 */
export async function showSystemNotification(params: {
  title: string;
  body: string;
  tag?: string;
  conversationId?: string;
  /** Trang mở ra khi bấm, bỏ trống = hội thoại Telegram */
  url?: string;
  onClickFallback?: () => void;
}): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
    body: params.body,
    icon: '/icon-192.png?v=2',
    badge: '/icon-192.png?v=2',
    tag: params.tag || params.conversationId || 'telehub-msg',
    renotify: true,
    silent: false,
    vibrate: [120, 60, 120],
    data: {
      conversationId: params.conversationId || '',
      url:
        params.url ||
        (params.conversationId
          ? `/inbox?conv=${encodeURIComponent(params.conversationId)}`
          : '/inbox'),
    },
  };

  if ('serviceWorker' in navigator) {
    try {
      let reg = await registerAppServiceWorker();
      if (!reg || !reg.active) {
        reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 3000)),
        ]);
      }
      if (reg && reg.active && typeof reg.showNotification === 'function') {
        await reg.showNotification(params.title, options);
        return true;
      }
    } catch {
      // Fall through to Desktop Notification constructor
    }
  }

  try {
    const n = new Notification(params.title, {
      body: params.body,
      icon: '/icon-192.png?v=2',
      tag: options.tag,
    });
    if (params.onClickFallback) {
      n.onclick = () => {
        window.focus();
        params.onClickFallback?.();
      };
    }
    return true;
  } catch {
    return false;
  }
}

export function usePwaState() {
  const isStandalone = computed(() => pwaInstalled.value || detectIsStandalone());
  const isIos = computed(() => detectIsIos());
  const isAndroid = computed(() => detectIsAndroid());
  const canInstall = computed(() => Boolean(deferredInstallPrompt.value) && !isStandalone.value);

  return {
    isStandalone,
    isIos,
    isAndroid,
    canInstall,
    notificationPermission,
    promptPwaInstall,
    refreshNotificationPermission,
  };
}
