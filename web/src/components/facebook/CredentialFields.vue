<script setup lang="ts">
import { computed, ref } from 'vue';
import { Eye, EyeOff } from 'lucide-vue-next';
import type { FacebookPersonalAuthMethod } from '@/utils/facebookApi';
import { inspectCookieText, inspectTokenText } from '@/utils/facebookSecrets';

/** Ô dán cookie và Access Token của nick Facebook, đọc thử ngay lúc dán. */
defineProps<{ mode: FacebookPersonalAuthMethod }>();
const cookie = defineModel<string>('cookie', { required: true });
const token = defineModel<string>('token', { required: true });
const show = ref(false);
const cookieHint = computed(() => inspectCookieText(cookie.value));
const tokenHint = computed(() => inspectTokenText(token.value));
const TONE = { ok: 'text-[#7ee0a0]', warn: 'text-[#ffc857]', error: 'text-[#ffb4a8]' };
</script>

<template>
  <div v-if="mode !== 'token'">
    <label class="block text-[13px] text-[#93a3b4]">
      Cookie Facebook
      <textarea
        v-model="cookie"
        rows="5"
        spellcheck="false"
        autocapitalize="off"
        placeholder="Dán đoạn vừa copy vào đây"
        class="field mt-1.5 resize-y break-all"
      />
    </label>
    <p v-if="cookieHint" class="mt-1.5 text-[13px]" :class="TONE[cookieHint.tone]">
      {{ cookieHint.message }}
    </p>
    <p v-else class="mt-1.5 text-[13px] text-[#93a3b4]">
      Nhận JSON của Cookie-Editor hoặc J2TEAM, chuỗi cookie thường, và dạng uid|pass|2fa|cookie.
    </p>
  </div>
  <div v-if="mode !== 'cookie'">
    <div class="flex items-center justify-between text-[13px] text-[#93a3b4]">
      <label for="fb-token">Access Token</label>
      <button
        type="button"
        class="inline-flex cursor-pointer items-center gap-1.5 hover:text-white"
        @click="show = !show"
      >
        <component :is="show ? EyeOff : Eye" class="h-4 w-4" /> {{ show ? 'Che lại' : 'Xem' }}
      </button>
    </div>
    <textarea
      v-if="show"
      id="fb-token"
      v-model="token"
      rows="3"
      spellcheck="false"
      placeholder="Bắt đầu bằng EAA"
      class="field mt-1.5 break-all"
    />
    <input
      v-else
      id="fb-token"
      v-model="token"
      type="password"
      autocomplete="new-password"
      placeholder="Bắt đầu bằng EAA"
      class="field mt-1.5"
    />
    <p v-if="tokenHint" class="mt-1.5 text-[13px]" :class="TONE[tokenHint.ok ? 'ok' : 'error']">
      {{ tokenHint.message }}
    </p>
  </div>
</template>
