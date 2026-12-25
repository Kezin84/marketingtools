<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { Loader2, Lock, Mail } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { useToastStore } from '@/stores/toast';

const router = useRouter();
const authStore = useAuthStore();
const toast = useToastStore();

const mode = ref<'login' | 'register'>('login');
const email = ref('');
const password = ref('');
const rememberMe = ref(true);
const errorMsg = ref('');

async function submit() {
  errorMsg.value = '';
  try {
    if (mode.value === 'login') {
      await authStore.loginEmail(email.value, password.value, rememberMe.value);
    } else {
      await authStore.registerEmail(email.value, password.value, rememberMe.value);
      toast.success('Đã tạo tài khoản quản trị thành công!');
    }
    await router.push('/inbox');
  } catch (err) {
    errorMsg.value = (err as Error).message;
  }
}

async function signInWithGoogle() {
  errorMsg.value = '';
  try {
    await authStore.loginGoogle(rememberMe.value);
    await router.push('/inbox');
  } catch (err) {
    errorMsg.value = (err as Error).message;
  }
}
</script>

<template>
  <div class="flex min-h-dvh items-center justify-center bg-slate-950 p-4">
    <div class="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900/90 p-7 shadow-2xl">
      <div class="mb-6 flex flex-col items-center text-center">
        <div
          class="mb-3 flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl bg-white shadow-xl shadow-sky-500/20 ring-1 ring-white/15"
        >
          <img
            src="/icon-192.png?v=3"
            alt="SUPER SONAI"
            class="h-full w-full object-cover"
          />
        </div>
        <h1 class="text-xl font-bold text-white">SUPER SONAI Admin</h1>
        <p class="mt-1 text-xs text-slate-400">
          Quản lý tập trung 11 tài khoản Telegram · Schedule · Rep tin nhắn
        </p>
      </div>

      <div
        v-if="errorMsg"
        class="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200"
      >
        {{ errorMsg }}
      </div>

      <form class="space-y-4" @submit.prevent="submit">
        <div>
          <label class="mb-1.5 block text-xs font-medium text-slate-300">Email quản trị</label>
          <div class="relative">
            <Mail class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              v-model="email"
              type="email"
              autocomplete="username"
              required
              placeholder="admin@yourdomain.com"
              class="w-full rounded-xl border border-slate-700 bg-slate-950 py-2.5 pr-3.5 pl-10 text-sm text-white outline-none focus:border-sky-500"
            />
          </div>
        </div>

        <div>
          <label class="mb-1.5 block text-xs font-medium text-slate-300">Mật khẩu</label>
          <div class="relative">
            <Lock class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              v-model="password"
              type="password"
              :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
              required
              minlength="6"
              placeholder="••••••••"
              class="w-full rounded-xl border border-slate-700 bg-slate-950 py-2.5 pr-3.5 pl-10 text-sm text-white outline-none focus:border-sky-500"
            />
          </div>
        </div>

        <label class="flex cursor-pointer items-center gap-2 text-xs text-slate-300 select-none">
          <input
            v-model="rememberMe"
            type="checkbox"
            class="h-4 w-4 rounded accent-sky-500"
          />
          <span>Duy trì đăng nhập trên thiết bị này (tự gia hạn phiên)</span>
        </label>

        <button
          type="submit"
          :disabled="authStore.loading"
          class="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-400 disabled:opacity-50"
        >
          <Loader2 v-if="authStore.loading" class="h-4 w-4 animate-spin" />
          <span>{{ mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản quản trị' }}</span>
        </button>
      </form>

      <div class="my-4 flex items-center gap-3 text-xs text-slate-500">
        <div class="h-px flex-1 bg-slate-800" />
        <span>hoặc</span>
        <div class="h-px flex-1 bg-slate-800" />
      </div>

      <button
        type="button"
        :disabled="authStore.loading"
        class="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-950 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
        @click="signInWithGoogle"
      >
        <span>Đăng nhập bằng Google</span>
      </button>

      <div class="mt-5 text-center text-xs text-slate-400">
        <button
          type="button"
          class="text-sky-400 hover:underline"
          @click="mode = mode === 'login' ? 'register' : 'login'"
        >
          {{
            mode === 'login'
              ? 'Lần đầu cài đặt? Tạo tài khoản Email/Password'
              : 'Đã có tài khoản? Quay lại đăng nhập'
          }}
        </button>
      </div>
    </div>
  </div>
</template>
