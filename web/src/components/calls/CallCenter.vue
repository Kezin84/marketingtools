<script setup lang="ts">
import CallWindow from '@/components/calls/CallWindow.vue';
import IncomingCall from '@/components/calls/IncomingCall.vue';
import { useCallsStore } from '@/stores/calls';

/** Cuộc gọi của mọi nền tảng, nổi trên mọi trang. */
const store = useCallsStore();
</script>

<template>
  <Teleport to="body">
    <CallWindow v-if="store.session" :session="store.session" />
    <div
      v-if="store.incoming.length"
      class="pointer-events-none fixed inset-x-0 top-0 z-[80] flex flex-col items-center gap-2 px-3 pt-[calc(env(safe-area-inset-top)+10px)] sm:pt-6"
    >
      <IncomingCall v-for="call in store.incoming" :key="call.id" :call="call" />
    </div>
  </Teleport>
</template>
