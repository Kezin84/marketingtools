<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { CheckCheck, ChevronRight, MessageCircle, Users, X } from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import NewsTodos from '@/components/layout/NewsTodos.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useLayoutStore } from '@/stores/layout';
import { useToastStore } from '@/stores/toast';
import { useTodosStore } from '@/stores/todos';
import { timeAgo } from '@/utils/clock';
import { useNewsFeed, type NewsTab } from '@/utils/newsFeed';
import { usePlatformTabs } from '@/utils/platformTabs';
import { formatDateTimeVN } from '@/utils/time';

/** Bảng mở từ cái chuông: mỗi nền tảng một ô tin mới, thêm cột việc trễ và việc hôm nay. */
const layout = useLayoutStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const todos = useTodosStore();
const { tabs, totalUnread } = usePlatformTabs();

const tab = ref<NewsTab>('unread');
const { rows, comments, open, clearAll } = useNewsFeed(() => tab.value);

const sub = computed(() => {
  const news = totalUnread.value ? `${totalUnread.value} tin chưa đọc` : 'Đã đọc hết tin';
  return todos.todayCount ? `${news}, ${todos.todayCount} việc phải xong hôm nay` : news;
});
const boxes = computed(() =>
  tabs.value.map((t) => {
    const list = rows.value[t.id];
    const waiting = t.id === 'facebook' && tab.value === 'unread' ? comments.waitingCount : 0;
    let empty = '';
    if (!list.length && !waiting) {
      if (!t.running.known) empty = 'Đang tải';
      else if (!t.running.all) empty = 'Chưa có nick nào';
      else if (!t.running.on) empty = 'Nick đang tắt nên chưa nhận được tin';
      else empty = tab.value === 'unread' ? 'Không có tin mới' : 'Chưa có tin nào';
    }
    return { ...t, list, waiting, empty };
  })
);

const close = (): void => {
  layout.boardOpen = false;
};
const clearing = ref(false);
async function clear(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Đánh dấu đã xem tất cả nền tảng?',
    message: 'Chỉ xoá số đỏ trên SUPER SONAI, người nhắn không thấy "đã xem".',
    detail: 'Khách của Trang chưa được trả lời cũng ra khỏi mục "Chưa rep". Bình luận giữ nguyên.',
    confirmText: 'Đã xem hết',
  });
  if (!ok || clearing.value) return;
  clearing.value = true;
  const failed = await clearAll();
  clearing.value = false;
  if (failed) toast.error(`Còn ${failed} chỗ chưa đánh dấu được, bấm lại lần nữa`);
  else toast.success('Đã đánh dấu đã xem hết');
}

function onKey(e: KeyboardEvent): void {
  // Nghe trước bảng hỏi lại và bảng chi tiết việc: chúng đang mở thì Esc là của chúng
  if (e.key === 'Escape' && !confirm.open && !todos.draft && !todos.opened) close();
}
onMounted(() => window.addEventListener('keydown', onKey, true));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true));
</script>

<template>
  <section
    aria-label="Tin mới và việc cần làm"
    class="@container absolute inset-0 z-40 flex flex-col bg-[#0e1621] text-slate-100"
  >
    <header class="flex h-[61px] shrink-0 items-center gap-1 pr-2 pl-4">
      <div class="min-w-0 flex-1">
        <h1 class="truncate text-[15.5px] leading-snug font-bold text-white">
          Tin mới và việc cần làm
        </h1>
        <p class="truncate text-xs text-[#93a3b4]">{{ sub }}</p>
      </div>
      <button
        type="button"
        class="icon-btn"
        title="Đã xem hết"
        aria-label="Đã xem hết"
        :disabled="clearing || totalUnread === 0"
        @click="clear"
      >
        <CheckCheck class="h-5 w-5" />
      </button>
      <button type="button" class="icon-btn" title="Đóng" aria-label="Đóng" @click="close">
        <X class="h-5 w-5" />
      </button>
    </header>
    <!-- Rộng: tin bên trái, cột việc bên phải. Hẹp: việc nằm trên rồi tới tin -->
    <div
      class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-4 @min-[1000px]:grid @min-[1000px]:grid-cols-[minmax(0,1fr)_clamp(320px,30%,384px)] @min-[1000px]:grid-rows-[auto_minmax(0,1fr)] @min-[1000px]:overflow-hidden"
    >
      <NewsTodos class="@min-[1000px]:col-start-2 @min-[1000px]:row-start-2" @close="close" />
      <div class="flex shrink-0 gap-1.5 px-1 @min-[1000px]:col-span-2 @min-[1000px]:row-start-1">
        <button
          v-for="t in [
            { id: 'unread', label: 'Chưa đọc' },
            { id: 'recent', label: 'Gần đây' },
          ] as const"
          :key="t.id"
          type="button"
          class="chip"
          :class="tab === t.id ? 'is-on' : ''"
          :aria-pressed="tab === t.id"
          @click="tab = t.id"
        >
          {{ t.label }}
        </button>
      </div>

      <div
        class="flex shrink-0 flex-col gap-3 @min-[640px]:grid @min-[640px]:auto-rows-[300px] @min-[640px]:grid-cols-2 @min-[1000px]:row-start-2 @min-[1000px]:min-h-0 @min-[1000px]:auto-rows-[minmax(220px,1fr)] @min-[1000px]:overflow-y-auto"
      >
        <section
          v-for="b in boxes"
          :key="b.id"
          :aria-label="b.label"
          class="flex min-h-0 shrink-0 flex-col overflow-hidden rounded-2xl bg-[#17212b]"
        >
          <RouterLink
            :to="b.to"
            class="flex h-12 shrink-0 items-center gap-2.5 px-3.5 hover:bg-white/5"
            :title="`Mở ${b.label}`"
            @click="close"
          >
            <PlatformIcon :name="b.id" class="h-[22px] w-[22px] shrink-0" />
            <h2 class="truncate text-[15px] font-bold text-white">{{ b.label }}</h2>
            <span v-if="b.unread" class="count">{{ b.unread > 99 ? '99+' : b.unread }}</span>
            <span class="ml-auto shrink-0 text-[13px] tabular-nums" :class="b.running.tone"
              >{{ b.running.text }} chạy</span
            >
          </RouterLink>
          <p
            v-if="b.empty"
            class="px-4 pt-1 pb-4 text-[13px] text-[#93a3b4] @min-[640px]:pt-8 @min-[640px]:text-center"
          >
            {{ b.empty }}
          </p>
          <div v-else class="min-h-0 flex-1 px-1.5 pb-1.5 @min-[640px]:overflow-y-auto">
            <RouterLink
              v-if="b.waiting"
              to="/facebook/comments"
              class="side-row flex w-full items-center gap-3 px-2.5 py-2"
              @click="close"
            >
              <span
                class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/8 text-white"
              >
                <MessageCircle class="h-5 w-5" />
              </span>
              <span class="min-w-0 flex-1 truncate text-sm font-semibold"
                >Bình luận chưa trả lời</span
              >
              <span class="count">{{ b.waiting }}</span>
              <ChevronRight class="h-4 w-4 shrink-0 text-(--dim)" />
            </RouterLink>
            <button
              v-for="r in b.list"
              :key="r.id"
              type="button"
              class="side-row flex w-full items-center gap-3 px-2.5 py-2"
              style="--av: 40px"
              @click="open(r)"
            >
              <TelegramAvatar
                v-if="r.telegram"
                :account-id="r.account"
                :entity-id="r.chat"
                :has-photo="r.telegram.hasPhoto"
                :name="r.name"
                :fallback-color="r.telegram.color"
                size="rail"
              />
              <FacebookAvatar v-else :src="r.src" :faces="r.faces" :name="r.name" size="rail" />
              <span class="min-w-0 flex-1">
                <span class="flex items-center gap-1">
                  <Users
                    v-if="r.group"
                    class="h-3.5 w-3.5 shrink-0 text-(--dim)"
                    aria-label="Nhóm"
                  />
                  <span class="truncate text-sm font-semibold">{{ r.name }}</span>
                  <span
                    class="ml-auto shrink-0 pl-1.5 text-xs text-(--dim)"
                    :title="formatDateTimeVN(r.at)"
                    >{{ timeAgo(r.at) }}</span
                  >
                </span>
                <span class="mt-0.5 flex min-h-[21px] items-center gap-2">
                  <span
                    class="min-w-0 flex-1 truncate text-[13px]"
                    :class="r.count ? 'text-[#dbe4ec]' : 'text-(--dim)'"
                    ><template v-if="r.sender">{{ r.sender }}: </template>{{ r.text }}</span
                  >
                  <span v-if="r.count" class="count" :class="r.count === '•' ? 'is-dot' : ''">{{
                    r.count === '•' ? '' : r.count
                  }}</span>
                </span>
                <span class="block truncate text-xs text-(--dim)">{{ r.nick }}</span>
              </span>
            </button>
          </div>
        </section>
      </div>
    </div>
  </section>
</template>
