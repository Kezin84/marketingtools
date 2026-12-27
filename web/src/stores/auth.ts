import { defineStore } from 'pinia';
import { ref } from 'vue';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  onIdTokenChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth } from '@/config/firebase';
import { clearStickerCache } from '@/utils/stickerCache';

const TOKEN_REFRESH_LEAD_MS = 15 * 60 * 1000; // Refresh proactively when < 15 min remain before 1h expiry
const TOKEN_CHECK_INTERVAL_MS = 5 * 60 * 1000; // Lightweight check every 5 min (resilient to tab sleep)

function parseJwtExpMs(jwt: string): number | null {
  try {
    const parts = jwt.split('.');
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(base64);
    const payload = JSON.parse(json) as { exp?: number };
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

async function applyAuthPersistence(remember: boolean): Promise<void> {
  if (!remember) {
    await setPersistence(auth, browserSessionPersistence).catch(() => undefined);
    return;
  }
  try {
    await setPersistence(auth, indexedDBLocalPersistence);
  } catch {
    await setPersistence(auth, browserLocalPersistence).catch(() => undefined);
  }
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(null);
  const idToken = ref<string>('');
  const ready = ref(false);
  const loading = ref(false);

  let initPromise: Promise<User | null> | null = null;
  let refreshTimer: number | null = null;
  let refreshInflight: Promise<string> | null = null;
  let listenersAttached = false;

  async function ensureFreshToken(force = false): Promise<string> {
    const currentUser = auth.currentUser;
    if (!currentUser) return '';

    if (!force && idToken.value) {
      const expMs = parseJwtExpMs(idToken.value);
      if (expMs && expMs - Date.now() > TOKEN_REFRESH_LEAD_MS) {
        return idToken.value;
      }
    }

    if (refreshInflight) return refreshInflight;
    refreshInflight = currentUser
      .getIdToken(true)
      .then((fresh) => {
        if (fresh) idToken.value = fresh;
        return idToken.value;
      })
      .catch(() => idToken.value)
      .finally(() => {
        refreshInflight = null;
      });
    return refreshInflight;
  }

  function startKeepAlive(): void {
    if (typeof window === 'undefined') return;
    if (!refreshTimer) {
      refreshTimer = window.setInterval(() => {
        if (auth.currentUser && !document.hidden) {
          void ensureFreshToken(false);
        }
      }, TOKEN_CHECK_INTERVAL_MS);
    }
    if (!listenersAttached) {
      listenersAttached = true;
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && auth.currentUser) {
          void ensureFreshToken(false);
        }
      });
      window.addEventListener('focus', () => {
        if (auth.currentUser) {
          void ensureFreshToken(false);
        }
      });
      window.addEventListener('online', () => {
        if (auth.currentUser) {
          void ensureFreshToken(true);
        }
      });
    }
  }

  function stopKeepAlive(): void {
    if (refreshTimer) {
      window.clearInterval(refreshTimer);
      refreshTimer = null;
    }
  }

  function init(): Promise<User | null> {
    if (initPromise) return initPromise;

    initPromise = (async () => {
      // Wait for IndexedDB/localStorage auth persistence to hydrate BEFORE checking currentUser
      await auth.authStateReady().catch(() => undefined);

      // Subscribe to onIdTokenChanged (fires on sign-in, sign-out, AND every silent 1h token refresh!)
      onIdTokenChanged(auth, async (u) => {
        user.value = u;
        if (u) {
          const tok = await u.getIdToken(false).catch(() => idToken.value);
          if (tok) idToken.value = tok;
          startKeepAlive();
          // If restored token is already near expiry after sleep, refresh immediately
          void ensureFreshToken(false);
        } else {
          idToken.value = '';
          stopKeepAlive();
        }
      });

      const current = auth.currentUser;
      user.value = current;
      if (current) {
        idToken.value = await current.getIdToken(false).catch(() => '');
        startKeepAlive();
        void ensureFreshToken(false);
      }
      ready.value = true;
      return current;
    })();

    return initPromise;
  }

  async function loginEmail(email: string, password: string, remember = true): Promise<void> {
    loading.value = true;
    try {
      await applyAuthPersistence(remember);
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      user.value = cred.user;
      idToken.value = await cred.user.getIdToken(true).catch(() => '');
      startKeepAlive();
    } finally {
      loading.value = false;
    }
  }

  async function registerEmail(email: string, password: string, remember = true): Promise<void> {
    loading.value = true;
    try {
      await applyAuthPersistence(remember);
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      user.value = cred.user;
      idToken.value = await cred.user.getIdToken(true).catch(() => '');
      startKeepAlive();
    } finally {
      loading.value = false;
    }
  }

  async function loginGoogle(remember = true): Promise<void> {
    loading.value = true;
    try {
      await applyAuthPersistence(remember);
      const provider = new GoogleAuthProvider();
      const cred = await signInWithPopup(auth, provider);
      user.value = cred.user;
      idToken.value = await cred.user.getIdToken(true).catch(() => '');
      startKeepAlive();
    } finally {
      loading.value = false;
    }
  }

  async function logout(): Promise<void> {
    stopKeepAlive();
    void clearStickerCache();
    await signOut(auth);
  }

  return {
    user,
    idToken,
    ready,
    loading,
    init,
    ensureFreshToken,
    loginEmail,
    registerEmail,
    loginGoogle,
    logout,
  };
});
