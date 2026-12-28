<script setup lang="ts">
import { computed, watch } from 'vue';
import {
  Bot,
  CalendarClock,
  Clock,
  Hand,
  ListOrdered,
  MousePointerClick,
  Plus,
  Send,
  ShieldCheck,
  UsersRound,
  X,
} from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import GroupModes from '@/components/facebook/groupposts/GroupModes.vue';
import GroupPicker from '@/components/facebook/groupposts/GroupPicker.vue';
import GroupPlan from '@/components/facebook/groupposts/GroupPlan.vue';
import PostBadge from '@/components/facebook/groupposts/PostBadge.vue';
import FacebookWhere from '@/components/facebook/posts/FacebookWhere.vue';
import PostWriter from '@/components/facebook/posts/PostWriter.vue';
import BulkStep from '@/components/outreach/BulkStep.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import GapBox from '@/components/posting/GapBox.vue';
import PostCompose from '@/components/posting/PostCompose.vue';
import { useConfirmStore } from '@/stores/confirm';
import { accKey, fbIdOf, useGroupPostsStore } from '@/stores/groupPosts';
import { useGroupShareDraftStore } from '@/stores/groupShareDraft';
import { useMessengerStore } from '@/stores/messenger';
import { CROSS, MAX_JOBS, MAX_POSTS, planTime } from '@/utils/groupPlan';
import { khoKey } from '@/utils/kho';
import type { PickRow } from '@/utils/nickPicker';
import { sayMoment } from '@/utils/postCalendar';
import { toLocalDateTimeInput } from '@/utils/time';

/** Soạn nhiều bài rồi chia vào nhiều nhóm Facebook, bằng nick và Trang */
const props = defineProps<{
  places: PickRow[];
  now: number;
  /** Trang đã kết nối đủ quyền đăng bài lên tường */
  pagesReady: boolean;
}>();
const emit = defineEmits<{ made: [id: string] }>();

const RISK_KEY = 'telehub_group_autopost_ok';
/** Khớp với điện thoại, xem worker facebook/groupRuns.ts */
const MIN_GAP = 2;
const MAX_GAP = 720;
const MAX_DAY = 50;
const MAX_AHEAD = 60 * 86_400_000;
const SPEEDS = [
  ['Nhanh', 2, 5],
  ['Vừa', 5, 15],
  ['Chậm', 15, 30],
] as const;
const WAYS = [
  { id: 'auto', label: 'Tự đăng', icon: Bot },
  { id: 'manual', label: 'Tự bấm', icon: Hand },
];
const TIMES = [
  { id: 'now', label: 'Đăng ngay', icon: Send },
  { id: 'plan', label: 'Hẹn giờ', icon: Clock },
];

const store = useGroupPostsStore();
const accounts = useGroupShareDraftStore();
const messenger = useMessengerStore();
const confirm = useConfirmStore();
const d = computed(() => store.draft);
const auto = computed(() => d.value.way === 'auto');
const way = computed({
  get: () => d.value.way as string,
  set: (id) => (d.value.way = id as 'auto' | 'manual'),
});
const time = computed({
  get: () => (d.value.scheduleOn ? 'plan' : 'now'),
  set: (id: string) => (d.value.scheduleOn = id === 'plan'),
});
const at = computed(() => (d.value.scheduleOn ? new Date(d.value.scheduleAt).getTime() || 0 : 0));
watch(
  () => d.value.scheduleOn,
  (on) => {
    if (on && !d.value.scheduleAt)
      d.value.scheduleAt = toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000));
  },
  { immediate: true }
);

const picked = computed(() => new Set(store.actors.map((a) => a.key)));
const picking = computed(() =>
  accounts.allAccs.find((a) => store.picking && accKey(a) === store.picking)
);
const kho = computed(() =>
  store.actors.map((a) => khoKey(a.acc.page ? 'page' : 'messenger', a.acc.id))
);

const files = computed({
  get: () => store.post.files,
  set: (v) => (store.post = { ...store.post, files: v }),
});
const text = computed({
  get: () => store.post.text,
  set: (v) => (store.post = { ...store.post, text: v }),
});
const isFilled = (p: { text: string; files: unknown[] }): boolean =>
  Boolean(p.text.trim() || p.files.length);

/** Còn thiếu gì thì chưa đăng được, rỗng = đủ */
const problem = computed(() => {
  const { posts, minMin, maxMin, perDay, mode } = d.value;
  if (store.loadState === 'outdated')
    return 'Điện thoại chưa có phần đăng vào nhóm. Cài gói mới trên điện thoại rồi thử lại.';
  if (!store.actors.length) return 'Chọn nhóm cho ít nhất một nick hoặc Trang.';
  const empty = posts.findIndex((p) => !isFilled(p));
  if (empty >= 0)
    return posts.length > 1 ? `Bài ${empty + 1} chưa có nội dung.` : 'Viết nội dung hoặc thêm ảnh.';
  if (store.jobs.length > MAX_JOBS)
    return `Nhiều quá, mỗi đợt tối đa ${MAX_JOBS.toLocaleString('vi-VN')} lượt. Bớt bài hoặc bớt nhóm.`;
  if (typeof minMin !== 'number' || typeof maxMin !== 'number') return 'Nhập đủ hai số phút nghỉ.';
  if (minMin > maxMin) return 'Phút nghỉ: số đầu phải nhỏ hơn hoặc bằng số sau.';
  if (minMin < (auto.value ? MIN_GAP : 0) || maxMin > MAX_GAP)
    return `Nghỉ giữa hai lượt từ ${auto.value ? MIN_GAP : 0} tới ${MAX_GAP} phút.`;
  if (auto.value) {
    const video = posts.findIndex((p) => p.files.some((f) => f.mimeType.startsWith('video/')));
    if (video >= 0) return `Bài ${video + 1} có video. Bài có video hãy chọn "Tự bấm".`;
    const bare = store.actors.filter((a) => !accounts.readerOf(a.acc));
    if (bare.length)
      return bare[0]!.acc.page
        ? `Trang ${bare[0]!.acc.option.name} cần một nick quản lý đã có cookie mới tự đăng được.`
        : `${bare.map((a) => a.acc.option.name).join(', ')} chưa có cookie nên không tự đăng được.`;
    const unknown = store.actors.flatMap((a) => a.groups).find((g) => !fbIdOf(g));
    if (unknown)
      return `Nhóm ${unknown.name} thêm bằng tay nên không tự đăng được. Bấm "Lấy nhóm mới" hoặc chọn "Tự bấm".`;
    if (typeof perDay !== 'number' || perDay < 1 || perDay > MAX_DAY)
      return `Mỗi ngày từ 1 tới ${MAX_DAY} lượt vào nhóm.`;
    if (mode === 'wall' && !props.pagesReady && store.actors.some((a) => a.acc.page))
      return 'Trang chưa kết nối đủ quyền đăng bài nên chưa đăng lên tường được.';
  }
  if (!d.value.scheduleOn) return '';
  if (!at.value) return 'Chọn ngày và giờ đăng.';
  if (at.value < props.now) return 'Giờ hẹn đã qua, chọn giờ khác.';
  return at.value > props.now + MAX_AHEAD ? 'Chỉ hẹn trước được tối đa 60 ngày.' : '';
});
const hint = computed(() => {
  const soon = store.actors.flatMap((a) => a.groups).filter((g) => store.freeAt(g)).length;
  return soon ? `${soon} nhóm vừa đăng gần đây, nội quy chưa cho đăng lại.` : '';
});
const modeNote = computed(() => {
  if (d.value.mode === 'cross')
    return `Có nhóm không cho đăng kèm thì Facebook có thể từ chối cả lượt ${CROSS} nhóm đó.`;
  if (d.value.mode === 'wall')
    return 'Bài lên tường để Công khai, thì người trong nhóm mới xem được.';
  return d.value.posts.length < 2 ? 'Mới có một bài nên nhóm nào cũng nhận bài này.' : '';
});
const timeNote = computed(() =>
  auto.value
    ? 'Điện thoại tự đăng, nhớ để điện thoại bật. Các nick chạy cùng lúc, mỗi nick một hàng riêng.'
    : 'Tới lượt nào điện thoại chép sẵn chữ và mở đúng nhóm, bạn dán vào rồi bấm Đăng. An toàn cho nick.'
);

const facts = computed(() => [
  { icon: UsersRound, label: 'Đăng vào', value: `${store.total} nhóm` },
  { icon: ListOrdered, label: 'Số lượt đăng', value: store.jobs.length },
  auto.value
    ? {
        icon: Clock,
        label: 'Đăng xong khoảng',
        value: store.jobs.length
          ? planTime(
              store.jobs,
              Number(d.value.minMin) || 0,
              Number(d.value.maxMin) || 0,
              Number(d.value.perDay) || 1
            )
          : 'Chưa rõ',
      }
    : { icon: MousePointerClick, label: 'Bạn bấm', value: `${store.jobs.length} lần` },
]);
const go = computed(() => {
  if (at.value) return { icon: CalendarClock, label: `Hẹn ${sayMoment(at.value)}` };
  return auto.value ? { icon: Send, label: 'Bắt đầu đăng' } : { icon: Hand, label: 'Bắt đầu' };
});

async function submit(): Promise<void> {
  if (problem.value || store.sending) return;
  if (auto.value) {
    const ok = (localStorage.getItem(RISK_KEY) || '').split(',').filter(Boolean);
    // Trang cũng đăng nhờ một nick, nên nick đó cũng chịu rủi ro
    const fresh = [...new Set(store.actors.map((a) => accounts.readerOf(a.acc)))].filter(
      (id) => !ok.includes(id)
    );
    if (fresh.length) {
      const agreed = await confirm.ask({
        title: `Tự đăng vào nhóm bằng ${fresh.length > 1 ? `${fresh.length} nick` : `nick ${messenger.nickName(fresh[0]!)}`}?`,
        message:
          'Facebook không cho phép công cụ tự đăng bằng nick cá nhân. Đăng nhiều nhóm dễ bị chặn đăng hoặc khoá nick, mất luôn tin nhắn và quyền trên các Trang của nick đó.',
        detail: 'Lần đầu nên đăng thử một bài chữ vào một nhóm của chính bạn.',
        confirmText: 'Tôi hiểu, cứ đăng',
        variant: 'danger',
      });
      if (!agreed) return;
      localStorage.setItem(RISK_KEY, [...ok, ...fresh].join(','));
    }
  }
  const id = await store.submit(at.value);
  if (id) emit('made', id);
}
</script>

<template>
  <PostCompose
    title="Bài nào vào nhóm nào"
    :facts="facts"
    :problem="problem"
    :hint="hint"
    :quiet="!store.actors.length && !d.posts.some(isFilled) && store.loadState !== 'outdated'"
    :go="go.label"
    :go-icon="go.icon"
    :busy="store.sending || store.uploading"
    :short="{
      label: `${store.total} nhóm, ${store.jobs.length} lượt`,
      value: auto ? `Khoảng ${facts[2]!.value}` : `Bạn bấm ${store.jobs.length} lần`,
    }"
    @go="submit"
  >
    <template #default="{ wide, width }">
      <FacebookWhere
        v-model:where="store.where"
        :places="places"
        :picked="picked"
        :wide="width >= 520"
        :groups="store.pickedOf"
        @toggle="store.picking = $event"
      />

      <BulkStep :n="2" title="Bài viết">
        <template #end>
          <div role="tablist" aria-label="Các bài" class="flex flex-wrap gap-1.5">
            <span
              v-for="(p, i) in d.posts"
              :key="p.id"
              class="flex h-8 items-center rounded-[10px]"
              :class="i === store.at ? 'bg-(--chat-own)' : 'bg-[#0e1621] hover:bg-[#121d2a]'"
            >
              <button
                type="button"
                role="tab"
                :aria-selected="i === store.at"
                class="flex h-full cursor-pointer items-center gap-1.5 rounded-[10px] pr-2.5 pl-1 text-[13px] font-semibold text-white"
                @click="store.at = i"
              >
                <PostBadge :post="i" /> Bài {{ i + 1 }}
              </button>
              <button
                v-if="i === store.at && d.posts.length > 1"
                type="button"
                class="mr-1 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[#dbe7f3] hover:bg-white/15"
                :aria-label="`Bỏ bài ${i + 1}`"
                :title="`Bỏ bài ${i + 1}`"
                @click="store.removePost(i)"
              >
                <X class="h-3.5 w-3.5" />
              </button>
            </span>
            <button
              v-if="d.posts.length < MAX_POSTS"
              type="button"
              class="chip !h-8"
              @click="store.addPost"
            >
              <Plus class="h-3.5 w-3.5" /> Thêm bài
            </button>
          </div>
        </template>
        <PostWriter
          :key="store.post.id"
          v-model:text="text"
          v-model:files="files"
          v-model:uploading="store.uploading"
          :kho="kho"
          @add="store.addFiles"
        />
      </BulkStep>

      <BulkStep :n="3" title="Chia bài vào nhóm thế nào">
        <GroupModes v-model="d.mode" :posts="d.posts.length" :width="width" />
        <p v-if="modeNote" class="text-[13px] text-[#93a3b4]">{{ modeNote }}</p>
      </BulkStep>

      <BulkStep :n="4" title="Khi nào đăng">
        <template #end>
          <SegTabs
            v-model="time"
            fit
            label="Khi nào đăng"
            :tabs="TIMES"
            :class="width >= 420 ? '' : 'w-full'"
          />
        </template>
        <SegTabs v-if="!wide" v-model="way" label="Ai bấm đăng" :tabs="WAYS" />
        <div class="grid gap-2.5" :class="width >= 520 ? 'grid-cols-2' : ''">
          <ChipPop
            v-if="d.scheduleOn"
            over="Bắt đầu lúc"
            :label="at ? sayMoment(at) : 'Chưa chọn'"
            :icon="CalendarClock"
          >
            <p class="mb-2.5 font-semibold text-white">Bắt đầu đăng lúc nào</p>
            <DateTimeInput24 v-model="d.scheduleAt" class="field" />
          </ChipPop>
          <GapBox
            v-model:min="d.minMin"
            v-model:max="d.maxMin"
            over="Nghỉ giữa hai lượt"
            unit="phút"
            :floor="auto ? MIN_GAP : 0"
            :speeds="SPEEDS"
          />
          <ChipPop
            v-if="auto"
            over="Mỗi nick một ngày"
            :label="`${d.perDay || 0} lượt vào nhóm`"
            :icon="ShieldCheck"
          >
            <p class="font-semibold text-white">Mỗi nick đăng nhiều nhất bao nhiêu nhóm một ngày</p>
            <div class="mt-2.5 flex flex-wrap items-center gap-1.5">
              <button
                v-for="n in [10, 20, 30, 50]"
                :key="n"
                type="button"
                class="chip"
                :class="d.perDay === n ? 'is-on' : ''"
                :aria-pressed="d.perDay === n"
                @click="d.perDay = n"
              >
                {{ n }}
              </button>
              <input
                v-model.number="d.perDay"
                type="number"
                inputmode="numeric"
                min="1"
                :max="MAX_DAY"
                aria-label="Số nhóm mỗi ngày"
                class="field !w-20 text-center"
              />
            </div>
            <p class="mt-3 text-xs text-[#93a3b4]">
              Đủ số này thì nick đó nghỉ, hôm sau tự đăng tiếp. Nick mới nên để 10.
            </p>
          </ChipPop>
        </div>
        <p class="text-[13px] text-[#93a3b4]">{{ timeNote }}</p>
      </BulkStep>
    </template>

    <template #preview><GroupPlan /></template>
    <template #above>
      <SegTabs v-model="way" label="Ai bấm đăng" :tabs="WAYS" />
    </template>
    <template #panel>
      <GroupPicker v-if="picking" :key="store.picking" :acc="picking" @close="store.picking = ''" />
    </template>
  </PostCompose>
</template>
