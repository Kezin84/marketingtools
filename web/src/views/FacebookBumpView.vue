<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { FileText, Plus } from 'lucide-vue-next';
import FacebookRail from '@/components/facebook/FacebookRail.vue';
import FacebookScopeLead from '@/components/facebook/FacebookScopeLead.vue';
import BumpAdd from '@/components/facebook/bump/BumpAdd.vue';
import BumpScreen from '@/components/facebook/bump/BumpScreen.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageGate from '@/components/page/PageGate.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookBumpStore } from '@/stores/facebookBump';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { useLayoutStore } from '@/stores/layout';
import type { BumpPost } from '@/utils/facebookApi';
import type { RailNick } from '@/utils/facebookRail';
import { formatShortTime } from '@/utils/time';

const store = useFacebookBumpStore();
const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const layout = useLayoutStore();
const route = useRoute();
const router = useRouter();

onMounted(() => {
  store.setViewing(true);
  void personal.load(personal.loadState === 'ready');
});
onBeforeUnmount(() => store.setViewing(false));

const scope = ref('all');
/** Điện thoại: đang xem một bài hoặc đang thêm bài */
const pane = ref(false);
/** Mã bài đang mở, "add" = đang thêm bài */
const openId = ref('');
const current = computed(() => store.posts.find((p) => p.id === openId.value));
function open(id: string): void {
  openId.value = id;
  pane.value = true;
}
// Bấm thông báo nhắc thì mở đúng bài
watch(
  () => route.query.post,
  (id) => {
    if (typeof id !== 'string' || !id) return;
    scope.value = 'all';
    open(id);
    void router.replace({ query: { ...route.query, post: undefined } });
  },
  { immediate: true }
);

// ── Trang và nick: lọc bài có acc đó bình luận hoặc bài của acc đó ──
const uses = (p: BumpPost, kind: 'nick' | 'page', id: string): boolean =>
  (kind === 'page' && p.pageId === id) || p.actors.some((a) => a.kind === kind && a.id === id);
const inScope = (p: BumpPost): boolean =>
  scope.value === 'all' ||
  uses(p, scope.value.startsWith('page:') ? 'page' : 'nick', scope.value.slice(5));
const due = (kind: 'nick' | 'page', id: string): number =>
  store.posts.filter((p) => p.due?.actor?.kind === kind && p.due.actor.id === id).length;
const railNicks = computed<RailNick[]>(() =>
  personal.accounts.map((a) => {
    const stopped = store.state?.stopped[`nick:${a.id}`];
    const n = store.posts.filter((p) => uses(p, 'nick', a.id)).length;
    return {
      id: a.id,
      name: messenger.nickName(a.id),
      count: due('nick', a.id),
      label: stopped
        ? 'Đang ngừng'
        : !a.hasCookie
          ? 'Chưa có cookie'
          : n
            ? `Chấm ${n} bài`
            : 'Chưa chấm bài nào',
      bad: a.status !== 'live' || Boolean(stopped),
    };
  })
);
const pageDue = computed(() =>
  Object.fromEntries(fb.enabledPages.map((p) => [p.id, due('page', p.id)]))
);
const pageStopped = computed(() =>
  Object.fromEntries(
    fb.enabledPages.flatMap((p) => {
      const s = store.state?.stopped[`page:${p.id}`];
      return s ? [[p.id, s.reason]] : [];
    })
  )
);
function pickScope(s: string): void {
  scope.value = s;
  if (current.value && !inScope(current.value)) openId.value = '';
  pane.value = false;
}
const scopeName = computed(() => {
  const id = scope.value.slice(5);
  if (scope.value === 'all') return `${store.posts.filter((p) => p.on).length} bài đang chạy`;
  return scope.value.startsWith('page:')
    ? fb.enabledPages.find((p) => p.id === id)?.name || ''
    : messenger.nickName(id);
});

// ── Danh sách ──
const sorted = computed(() =>
  store.posts
    .filter(inScope)
    .sort(
      (a, b) =>
        Number(Boolean(b.due)) - Number(Boolean(a.due)) ||
        Number(b.on) - Number(a.on) ||
        (a.on ? a.nextAt - b.nextAt : 0)
    )
);
/** Chưa mở bài nào: máy tính mở sẵn bài đầu, chưa có bài thì mở phần thêm */
const shown = computed(() =>
  openId.value === 'add' ? undefined : current.value || sorted.value[0]
);
function status(p: BumpPost): { text: string; tone: string } {
  if (store.state?.running === p.id) return { text: 'Đang chấm', tone: 'text-(--chat-tick)' };
  if (p.due) return { text: 'Tới giờ, chờ mình chấm', tone: 'text-[#ffc857]' };
  if (p.error) return { text: p.on ? 'Đang gặp lỗi' : 'Đã tắt vì lỗi', tone: 'text-[#ffb4a8]' };
  if (!p.on) return { text: 'Đang tắt', tone: 'text-(--dim)' };
  return { text: `Lượt tới ${formatShortTime(p.nextAt)}`, tone: 'text-[#7ee0a0]' };
}
</script>

<template>
  <PageGate v-if="store.loadState === 'idle'" loading />
  <PageGate
    v-else-if="store.loadState !== 'ready'"
    :title="
      store.loadState === 'outdated' ? 'Điện thoại chưa có phần Up bài' : 'Chưa tải được danh sách'
    "
    :text="
      store.loadState === 'outdated'
        ? 'Cài gói cập nhật mới lên điện thoại rồi bấm Thử lại.'
        : store.loadError
    "
  >
    <button type="button" class="pbtn is-main" @click="store.load()">Thử lại</button>
  </PageGate>
  <PageColumns v-else :open="pane">
    <template #rail>
      <FacebookRail
        :scope="scope"
        all-name="Tất cả bài"
        :total="store.dueCount"
        :counts="pageDue"
        count-title="Bài tới giờ, chờ mình chấm"
        :errors="pageStopped"
        :nicks="railNicks"
        :pages="fb.enabledPages"
        @select="pickScope"
      />
    </template>
    <template #list>
      <ListPane rail title="Up bài" :sub="scopeName">
        <template #lead><FacebookScopeLead :scope="scope" :name="scopeName" /></template>
        <template #actions>
          <button
            v-if="layout.isDesktop"
            type="button"
            class="icon-btn"
            :class="shown ? '' : 'is-on'"
            title="Thêm bài cần up"
            aria-label="Thêm bài cần up"
            @click="open('add')"
          >
            <Plus class="h-5 w-5" />
          </button>
        </template>
        <ListRow
          v-for="p in sorted"
          :key="p.id"
          :title="p.text || 'Bài không có chữ'"
          :on="layout.isDesktop && shown?.id === p.id"
          :count="p.due ? 1 : 0"
          @click="open(p.id)"
        >
          <template #lead>
            <img
              v-if="p.picture"
              :src="p.picture"
              alt=""
              loading="lazy"
              referrerpolicy="no-referrer"
              class="h-11 w-11 rounded-xl object-cover"
            />
            <span
              v-else
              class="flex h-11 w-11 items-center justify-center rounded-full text-white"
              :class="layout.isDesktop && shown?.id === p.id ? 'bg-white/20' : 'bg-[#42525f]'"
              ><FileText class="h-5 w-5"
            /></span>
          </template>
          <template #sub>
            <span class="block truncate text-[13px] text-(--dim)">{{ p.placeName }}</span>
            <span
              class="block truncate text-xs"
              :class="layout.isDesktop && shown?.id === p.id ? 'text-(--dim)' : status(p).tone"
              >{{ status(p).text }}</span
            >
          </template>
        </ListRow>
        <p v-if="!sorted.length" class="px-4 py-10 text-center text-sm text-[#93a3b4]">
          {{
            store.posts.length
              ? 'Acc này chưa chấm bài nào.'
              : 'Bình luận vào bài đã đăng để bài nổi lên lại. Thêm bài đầu tiên để bắt đầu.'
          }}
        </p>
        <template v-if="!layout.isDesktop" #foot>
          <button type="button" class="pbtn is-main w-full" @click="open('add')">
            <Plus class="h-4 w-4" /> Thêm bài cần up
          </button>
        </template>
      </ListPane>
    </template>
    <BumpScreen
      v-if="shown"
      :key="shown.id"
      :post="shown"
      @back="pane = false"
      @removed="((openId = ''), (pane = false))"
    />
    <BumpAdd v-else back :scope="scope" @back="((pane = false), (openId = ''))" @added="open" />
  </PageColumns>
</template>
