<script setup lang="ts">
/** Khung chờ khi mở cuộc trò chuyện: bong bóng mờ, dưới cùng là tin cuối đã biết từ danh sách */
defineProps<{ last?: string; mine?: boolean }>();

const ROWS = [
  { mine: false, w: '46%', h: 38 },
  { mine: false, w: '62%', h: 58 },
  { mine: true, w: '38%', h: 38 },
  { mine: false, w: '30%', h: 38 },
  { mine: true, w: '55%', h: 58 },
  { mine: true, w: '34%', h: 38 },
];
</script>

<template>
  <div
    class="late-in pointer-events-none absolute inset-0 overflow-hidden px-2.5 py-3 lg:px-5 lg:py-4"
    role="status"
  >
    <span class="sr-only">Đang tải tin nhắn</span>
    <div class="mx-auto flex h-full max-w-[880px] flex-col justify-end gap-2 lg:pl-10">
      <div
        v-for="(r, i) in ROWS"
        :key="i"
        aria-hidden="true"
        class="animate-pulse rounded-[14px] motion-reduce:animate-none"
        :class="r.mine ? 'self-end bg-(--chat-own)/45' : 'self-start bg-[#182533]'"
        :style="{ width: r.w, height: `${r.h}px`, animationDelay: `${i * 90}ms` }"
      />
      <p
        v-if="last"
        class="line-clamp-4 max-w-[80%] rounded-[14px] px-3 py-1.5 text-[15px] leading-[21px] break-words text-slate-100"
        :class="
          mine
            ? 'self-end rounded-br-[4px] bg-(--chat-own)'
            : 'self-start rounded-bl-[4px] bg-[#182533]'
        "
      >
        {{ last }}
      </p>
    </div>
  </div>
</template>
