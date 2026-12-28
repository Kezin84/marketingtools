<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { Loader2, Lock, Mail } from 'lucide-vue-next';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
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
  <div class="tg-chat-bg flex min-h-dvh items-center justify-center p-4 text-slate-200">
    <div class="w-full max-w-md rounded-3xl bg-[#17212b] p-7 text-sm shadow-2xl">
      <div class="mb-6 flex flex-col items-center text-center">
        <img
          src="/icon-192.png?v=3"
          alt=""
          class="mb-3 h-14 w-14 rounded-2xl bg-white object-cover shadow-xl"
        />
        <h1 class="text-xl font-bold text-white">SUPER SONAI</h1>
        <p class="mt-1 text-[13px] text-[#93a3b4]">
          Tin nhắn, bài đăng và khách hàng của mọi nền tảng
        </p>
      </div>

      <p
        v-if="errorMsg"
        role="alert"
        class="mb-4 rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[13px] text-[#ffb4a8]"
      >
        {{ errorMsg }}
      </p>

      <form class="space-y-4" @submit.prevent="submit">
        <label class="block">
          <span class="mb-1.5 block text-[13px] text-[#93a3b4]">Email</span>
          <span class="relative block">
            <Mail
              class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#7f8fa0]"
            />
            <input
              v-model="email"
              type="email"
              autocomplete="username"
              required
              class="field !pl-10"
            />
          </span>
        </label>
        <label class="block">
          <span class="mb-1.5 block text-[13px] text-[#93a3b4]">Mật khẩu</span>
          <span class="relative block">
            <Lock
              class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#7f8fa0]"
            />
            <input
              v-model="password"
              type="password"
              :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
              required
              minlength="6"
              class="field !pl-10"
            />
          </span>
        </label>
        <div class="flex items-center justify-between gap-3">
          <span>Giữ đăng nhập trên máy này</span>
          <SwitchToggle v-model="rememberMe" label="Giữ đăng nhập trên máy này" />
        </div>
        <button type="submit" class="pbtn is-main w-full" :disabled="authStore.loading">
          <Loader2 v-if="authStore.loading" class="h-4 w-4 animate-spin" />
          {{ mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản quản trị' }}
        </button>
      </form>

      <div class="my-4 flex items-center gap-3 text-xs text-[#93a3b4]">
        <span class="h-px flex-1 bg-white/10" />hoặc<span class="h-px flex-1 bg-white/10" />
      </div>
      <button
        type="button"
        class="pbtn w-full"
        :disabled="authStore.loading"
        @click="signInWithGoogle"
      >
        Đăng nhập bằng Google
      </button>
      <button
        type="button"
        class="mt-5 block w-full cursor-pointer text-center text-[13px] text-(--chat-tick) hover:underline"
        @click="mode = mode === 'login' ? 'register' : 'login'"
      >
        {{
          mode === 'login'
            ? 'Lần đầu cài đặt? Tạo tài khoản'
            : 'Đã có tài khoản? Quay lại đăng nhập'
        }}
      </button>
    </div>
  </div>
</template>
