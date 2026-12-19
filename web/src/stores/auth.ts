import { defineStore } from 'pinia';
import { ref } from 'vue';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth } from '@/config/firebase';

export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(null);
  const idToken = ref<string>('');
  const ready = ref(false);
  const loading = ref(false);
  let initialized = false;
  let refreshTimer: number | null = null;

  function init(): Promise<User | null> {
    if (initialized) return Promise.resolve(user.value);
    initialized = true;

    return new Promise((resolve) => {
      onAuthStateChanged(auth, async (u) => {
        user.value = u;
        if (u) {
          idToken.value = await u.getIdToken().catch(() => '');
          if (refreshTimer) window.clearInterval(refreshTimer);
          refreshTimer = window.setInterval(async () => {
            if (auth.currentUser) {
              idToken.value = await auth.currentUser.getIdToken(true).catch(() => idToken.value);
            }
          }, 45 * 60 * 1000);
        } else {
          idToken.value = '';
          if (refreshTimer) {
            window.clearInterval(refreshTimer);
            refreshTimer = null;
          }
        }
        if (!ready.value) {
          ready.value = true;
          resolve(u);
        }
      });
    });
  }

  async function loginEmail(email: string, password: string): Promise<void> {
    loading.value = true;
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } finally {
      loading.value = false;
    }
  }

  async function registerEmail(email: string, password: string): Promise<void> {
    loading.value = true;
    try {
      await createUserWithEmailAndPassword(auth, email.trim(), password);
    } finally {
      loading.value = false;
    }
  }

  async function loginGoogle(): Promise<void> {
    loading.value = true;
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
    } finally {
      loading.value = false;
    }
  }

  async function logout(): Promise<void> {
    await signOut(auth);
  }

  return {
    user,
    idToken,
    ready,
    loading,
    init,
    loginEmail,
    registerEmail,
    loginGoogle,
    logout,
  };
});
