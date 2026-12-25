<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft, FileText, Loader2, Plus, TrendingUp } from 'lucide-vue-next';
import BumpAdd from '@/components/facebook/BumpAdd.vue';
import BumpEditor from '@/components/facebook/BumpEditor.vue';
import { useFacebookBumpStore } from '@/stores/facebookBump';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import type { BumpPost } from '@/utils/facebookApi';
import { formatDateTimeVN } from '@/utils/time';

const store = useFacebookBumpStore();
const personal = useFacebookPersonalStore();
const route = useRoute();
const router = useRouter();

onMounted(() => {
  store.setViewing(true);
  void personal.load(personal.loadState === 'ready');
});
onBeforeUnmount(() => store.setViewing(false));

/** Mã bài đang mở, "add" = đang thêm bài, rỗng = danh sách (điện thoại) */
const openId = ref('');
const current = computed(() => store.posts.find((p) => p.id === openId.value));
const adding = computed(() => openId.value === 'add');
// Chưa có bài nào thì mở luôn phần thêm bài
watch(
  () => store.loadState === 'ready' && !store.posts.length,
  (empty) => {
    if (empty) openId.value = 'add';
  },
  { immediate: true }
);
const showList = computed(() => store.posts.length > 0);

// Bấm thông báo nhắc thì mở đúng bài
watch(
  () => route.query.post,
  (id) => {
    if (typeof id !== 'string' || !id) return;
    openId.value = id;
    void router.replace({ query: { ...route.query, post: undefined } });
  },
  { immediate: true }
);

const sorted = computed(() =>
  [...store.posts].sort(
    (a, b) =>
      Number(Boolean(b.due)) - Number(Boolean(a.due)) ||
      Number(b.on) - Number(a.on) ||
      (a.on ? a.nextAt - b.nextAt : 0)
  )
);
/** Hôm nay chỉ ghi giờ, ngày khác thì thêm ngày */
function nextTime(at: number): string {
  const [time, day] = formatDateTimeVN(at).split(' ');
  return day === formatDateTimeVN(Date.now()).split(' ')[1]
    ? time
    : `${time} ngày ${day.slice(0, 5)}`;
}
function status(p: BumpPost): { text: string; tone: string } {
  if (store.state?.running === p.id) return { text: 'Đang chấm...', tone: 'text-sky-300' };
  if (p.due) return { text: 'Tới giờ, chờ bạn chấm', tone: 'text-amber-300' };
  if (p.error) return { text: p.on ? 'Đang gặp lỗi' : 'Đã tắt vì lỗi', tone: 'text-rose-300' };
  if (!p.on) return { text: 'Đang tắt', tone: 'text-slate-400' };
  return { text: `Lượt tới ${nextTime(p.nextAt)}`, tone: 'text-emerald-300' };
}
</script>

<template>
  <div class="flex h-full w-full flex-col bg-slate-950 text-sm text-slate-200">
    <div class="min-h-0 flex-1 overflow-y-auto">
      <div class="mx-auto max-w-6xl space-y-4 p-3 lg:p-5">
        <div class="flex items-center gap-3">
          <button
            v-if="showList && (current || adding)"
            type="button"
            class="-ml-1 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 lg:hidden"
            aria-label="Về danh sách bài"
            @click="openId = ''"
          >
            <ArrowLeft class="h-5 w-5" />
          </button>
          <div class="min-w-0 flex-1">
            <h1 class="text-lg font-bold text-white">Up bài</h1>
            <p class="text-xs text-slate-400">Bình luận vào bài đã đăng để bài nổi lên lại.</p>
          </div>
          <button
            v-if="showList && !adding"
            type="button"
            class="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-500"
            @click="openId = 'add'"
          >
            <Plus class="h-4 w-4" />Thêm bài
          </button>
        </div>

        <p
          v-if="store.loadState === 'idle'"
          class="flex items-center justify-center gap-2 py-16 text-slate-400"
        >
          <Loader2 class="h-4 w-4 animate-spin" />Đang tải
        </p>
        <div
          v-else-if="store.loadState !== 'ready'"
          class="rounded-2xl border border-slate-800 bg-slate-900/70 px-5 py-10 text-center"
        >
          <TrendingUp class="mx-auto h-8 w-8 text-slate-500" />
          <h2 class="mt-3 font-semibold text-white">
            {{
              store.loadState === 'outdated' ? 'Điện thoại chưa có phần Up bài' : 'Chưa tải được'
            }}
          </h2>
          <p class="mt-1 text-xs text-slate-400">
            {{
              store.loadState === 'outdated'
                ? 'Cài gói cập nhật mới lên điện thoại rồi mở lại trang này.'
                : store.loadError
            }}
          </p>
          <button
            type="button"
            class="mt-4 min-h-11 cursor-pointer rounded-xl border border-slate-700 px-4 text-sm font-semibold hover:bg-slate-800"
            @click="store.load()"
          >
            Thử lại
          </button>
        </div>

        <div
          v-else
          class="grid grid-cols-1 items-start gap-4"
          :class="showList ? 'lg:grid-cols-[20rem_minmax(0,1fr)]' : ''"
        >
          <ul
            v-if="showList"
            class="space-y-1.5 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto"
            :class="current || adding ? 'hidden lg:block' : ''"
            aria-label="Bài đang up"
          >
            <li v-for="p in sorted" :key="p.id">
              <button
                type="button"
                class="flex w-full cursor-pointer items-center gap-3 rounded-xl border p-2.5 text-left transition"
                :class="
                  p.id === openId
                    ? 'border-blue-500/60 bg-blue-500/15'
                    : 'border-slate-800 bg-slate-900/70 hover:bg-slate-800'
                "
                :aria-current="p.id === openId ? 'true' : undefined"
                @click="openId = p.id"
              >
                <img
                  v-if="p.picture"
                  :src="p.picture"
                  alt=""
                  loading="lazy"
                  referrerpolicy="no-referrer"
                  class="h-12 w-12 shrink-0 rounded-lg object-cover"
                />
                <span
                  v-else
                  class="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-slate-400"
                  ><FileText class="h-5 w-5"
                /></span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-semibold text-slate-100">{{
                    p.text || 'Bài không có chữ'
                  }}</span>
                  <span class="block truncate text-xs text-slate-400">{{ p.placeName }}</span>
                  <span class="block truncate text-xs font-medium" :class="status(p).tone">{{
                    status(p).text
                  }}</span>
                </span>
              </button>
            </li>
          </ul>

          <BumpAdd v-if="adding" @added="openId = $event" />
          <BumpEditor
            v-else-if="current"
            :key="current.id"
            :post="current"
            @removed="openId = ''"
          />
          <p
            v-else
            class="hidden rounded-2xl border border-dashed border-slate-800 px-4 py-20 text-center text-xs text-slate-400 lg:block"
          >
            Chọn một bài bên trái để cài đặt.
          </p>
        </div>
      </div>
    </div>
  </div>
</template>
