<script setup lang="ts">
import { computed, ref } from 'vue';
import { Phone, Video } from 'lucide-vue-next';
import { useCallsStore } from '@/stores/calls';
import type { CallTarget } from '@/utils/calls/callApi';

/** Nút gọi thoại, gọi video trên đầu khung chat. Điện thoại chật nên gộp thành một nút. */
const props = defineProps<{ target: CallTarget }>();
const store = useCallsStore();

/** Worker cũ chưa gọi được thì không hiện nút */
const ready = computed(() => store.platforms.includes(props.target.platform));
const menu = ref(false);

function call(video: boolean): void {
  menu.value = false;
  void store.start(props.target, video);
}

const button =
  'h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:cursor-default disabled:opacity-40';
const item =
  'flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left text-slate-100 transition active:bg-slate-800';
</script>

<template>
  <template v-if="ready">
    <button
      type="button"
      :class="[button, 'hidden lg:flex']"
      title="Gọi thoại"
      aria-label="Gọi thoại"
      :disabled="Boolean(store.live)"
      @click="call(false)"
    >
      <Phone class="h-4.5 w-4.5" />
    </button>
    <button
      type="button"
      :class="[button, 'hidden lg:flex']"
      title="Gọi video"
      aria-label="Gọi video"
      :disabled="Boolean(store.live)"
      @click="call(true)"
    >
      <Video class="h-5 w-5" />
    </button>
    <div class="relative lg:hidden">
      <button
        type="button"
        :class="[button, 'flex']"
        aria-label="Gọi"
        aria-haspopup="menu"
        :aria-expanded="menu"
        :disabled="Boolean(store.live)"
        @click="menu = !menu"
      >
        <Phone class="h-4.5 w-4.5" />
      </button>
      <template v-if="menu">
        <div class="fixed inset-0 z-40" @click="menu = false" />
        <div
          role="menu"
          class="absolute top-11 right-0 z-50 w-44 rounded-2xl border border-slate-700/90 bg-slate-900 p-1.5 text-[13px] font-medium shadow-2xl"
        >
          <button type="button" role="menuitem" :class="item" @click="call(false)">
            <Phone class="h-4 w-4 text-slate-400" /> Gọi thoại
          </button>
          <button type="button" role="menuitem" :class="item" @click="call(true)">
            <Video class="h-4 w-4 text-slate-400" /> Gọi video
          </button>
        </div>
      </template>
    </div>
  </template>
</template>
