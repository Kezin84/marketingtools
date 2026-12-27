<script setup lang="ts">
import { computed } from 'vue';
import { BellOff, Phone, PhoneOff, Video } from 'lucide-vue-next';
import CallAvatar from '@/components/calls/CallAvatar.vue';
import { useCallsStore } from '@/stores/calls';
import { PLATFORM_NAMES, type LiveCall } from '@/utils/calls/callApi';

/** Thẻ có người gọi đến. */
const props = defineProps<{ call: LiveCall }>();
const store = useCallsStore();

const silenced = computed(() => store.silenced.includes(props.call.id));
const busy = computed(() => Boolean(store.live));
const round =
  'flex h-12 w-12 cursor-pointer items-center justify-center rounded-full text-white transition active:scale-95 disabled:opacity-50';
</script>

<template>
  <div
    role="alertdialog"
    :aria-label="`${call.name} đang gọi`"
    :data-chat="call.platform"
    class="pointer-events-auto w-full rounded-3xl border border-white/10 bg-[#17212b] p-4 text-slate-100 shadow-2xl shadow-black/60 sm:w-[380px]"
  >
    <div class="flex items-center gap-3">
      <span class="relative shrink-0">
        <span
          v-if="!silenced"
          class="absolute inset-0 animate-ping rounded-full bg-(--chat-accent)/40"
          aria-hidden="true"
        />
        <CallAvatar :call="call" :size="52" class="relative" />
        <img
          :src="`/push/${call.platform === 'page' ? 'facebook' : call.platform}.png`"
          alt=""
          class="absolute -right-1 -bottom-1 h-5 w-5 rounded-full ring-2 ring-[#17212b]"
        />
      </span>
      <div class="min-w-0 flex-1">
        <p class="truncate text-base font-bold" :title="call.name">{{ call.name }}</p>
        <p class="truncate text-[13px] text-slate-300">
          {{ call.video ? 'Đang gọi video cho bạn' : 'Đang gọi cho bạn' }}
        </p>
        <p class="truncate text-xs text-slate-400">
          {{ PLATFORM_NAMES[call.platform] }}, nick
          <b class="font-semibold text-(--chat-tick)">{{ call.nick }}</b>
        </p>
      </div>
      <button
        v-if="!silenced"
        type="button"
        class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center self-start rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white"
        title="Tắt chuông cuộc gọi này"
        aria-label="Tắt chuông"
        @click="store.silence(call.id)"
      >
        <BellOff class="h-4.5 w-4.5" />
      </button>
    </div>
    <p v-if="busy" class="mt-3 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
      Bấm nghe thì cuộc gọi bạn đang nói sẽ tắt.
    </p>
    <div class="mt-4 flex items-start justify-around text-center text-xs text-slate-300">
      <div class="flex w-20 flex-col items-center gap-1.5">
        <button
          type="button"
          :class="[round, 'bg-[#e53935] hover:bg-[#ef4b47]']"
          aria-label="Từ chối"
          @click="store.decline(call)"
        >
          <PhoneOff class="h-5.5 w-5.5" />
        </button>
        Từ chối
      </div>
      <div v-if="call.video" class="flex w-20 flex-col items-center gap-1.5">
        <button
          type="button"
          :class="[round, 'bg-white/15 hover:bg-white/25']"
          aria-label="Chỉ nghe tiếng"
          :disabled="Boolean(store.answering)"
          @click="store.accept(call, false)"
        >
          <Phone class="h-5.5 w-5.5" />
        </button>
        Chỉ nghe tiếng
      </div>
      <div class="flex w-20 flex-col items-center gap-1.5">
        <button
          type="button"
          :class="[round, 'bg-[#22a55b] hover:bg-[#2bb968]']"
          :aria-label="call.video ? 'Nghe và bật camera' : 'Nghe'"
          :disabled="Boolean(store.answering)"
          @click="store.accept(call, call.video)"
        >
          <component :is="call.video ? Video : Phone" class="h-5.5 w-5.5" />
        </button>
        {{ call.video ? 'Nghe, bật camera' : 'Nghe' }}
      </div>
    </div>
  </div>
</template>
