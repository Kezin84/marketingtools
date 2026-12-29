<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  Bell,
  Bot,
  CalendarClock,
  Clock,
  Flag,
  Globe2,
  MessageCircle,
  Send,
  UserRound,
  X,
} from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import FacebookWhere from '@/components/facebook/posts/FacebookWhere.vue';
import PostInput from '@/components/facebook/posts/PostInput.vue';
import PostPreview from '@/components/facebook/PostPreview.vue';
import BulkStep from '@/components/outreach/BulkStep.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import PostCompose from '@/components/posting/PostCompose.vue';
import PostStage from '@/components/posting/PostStage.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { useGroupPostsStore } from '@/stores/groupPosts';
import { usePersonalPostsStore } from '@/stores/personalPosts';
import type { PersonalPost } from '@/utils/facebookApi';
import { khoKey } from '@/utils/kho';
import type { PickRow } from '@/utils/nickPicker';
import { sayMoment } from '@/utils/postCalendar';
import { activeMentions, pageTimeProblem } from '@/utils/postExtras';
import { toLocalDateTimeInput } from '@/utils/time';

/** Soạn một bài rồi đăng lên nhiều Trang và nick cá nhân */
const props = defineProps<{ places: PickRow[]; picked: Set<string>; now: number }>();
const emit = defineEmits<{ toggle: [id: string]; all: []; made: [] }>();

const NOTICE_KEY = 'telehub_facebook_live_notice_closed';
const RISK_KEY = 'telehub_personal_autopost_ok';
const AUDIENCES: Array<{ id: PersonalPost['audience']; label: string }> = [
  { id: 'SELF', label: 'Chỉ mình tôi' },
  { id: 'FRIENDS', label: 'Bạn bè' },
  { id: 'EVERYONE', label: 'Công khai' },
];
const WAYS = [
  {
    id: 'remind',
    label: 'Nhắc mình đăng',
    icon: Bell,
    sub: 'Tới giờ điện thoại báo, bạn tự bấm Đăng trên Facebook. An toàn cho nick.',
  },
  {
    id: 'auto',
    label: 'Tự đăng',
    icon: Bot,
    sub: 'Điện thoại đăng luôn bằng nick, Facebook có thể khoá nick. Mỗi nick tối đa 5 bài trong 24 giờ, cách nhau ít nhất 30 phút.',
  },
] as const;

const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const personalPosts = usePersonalPostsStore();
const store = useFacebookPostsStore();
const groupPosts = useGroupPostsStore();
const confirm = useConfirmStore();

const d = computed(() => store.draft);
const chosen = computed(() => props.places.filter((p) => props.picked.has(p.id)));
const idsOf = (kind: 'page:' | 'nick:') =>
  chosen.value
    .filter((p) => p.id.startsWith(kind))
    .map((p) => ({ id: p.id.slice(5), name: p.name }));
const pages = computed(() => idsOf('page:'));
const cookiePages = computed(() =>
  pages.value.filter((p) => {
    const found = fb.enabledPages.find((x) => x.id === p.id);
    return Boolean(found && !(fb.hasPageApi(found) && fb.status?.canPost));
  })
);
const apiPages = computed(() =>
  pages.value.filter((p) => !cookiePages.value.some((c) => c.id === p.id))
);
const nicks = computed(() => idsOf('nick:'));
const kho = computed(() => [
  ...pages.value.map((p) => khoKey('page', p.id)),
  ...nicks.value.map((n) => khoKey('messenger', n.id)),
]);

const noticeClosed = ref(localStorage.getItem(NOTICE_KEY) === '1');
function closeNotice(): void {
  noticeClosed.value = true;
  localStorage.setItem(NOTICE_KEY, '1');
}

// ---- Khi nào đăng ----
const MODES = [
  { id: 'now', label: 'Đăng ngay', icon: Send },
  { id: 'plan', label: 'Hẹn giờ', icon: Clock },
];
const mode = computed({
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
const auto = computed(() => d.value.mode === 'auto');
const audience = computed(() => AUDIENCES.find((a) => a.id === d.value.audience)!.label);

const filled = computed(() => Boolean(d.value.text.trim() || d.value.files.length));
const isVideo = computed(() => d.value.files.some((f) => f.mimeType.startsWith('video/')));
const feelingBlocked = computed(() => {
  if (nicks.value.length && auto.value)
    return 'Bài tự đăng của nick chưa gắn được cảm xúc. Chọn "Nhắc mình đăng" thì gắn được.';
  if (cookiePages.value.length)
    return 'Trang dùng cookie chưa gắn được cảm xúc.';
  if (!pages.value.length) return '';
  if (isVideo.value) return 'Bài có video của Trang chưa gắn được cảm xúc.';
  return d.value.scheduleOn ? 'Facebook không cho Trang hẹn giờ bài có cảm xúc.' : '';
});
const placeBlocked = computed(() =>
  pages.value.length && isVideo.value ? 'Bài có video của Trang chưa gắn được vị trí.' : ''
);
/** Còn thiếu gì thì chưa đăng được, rỗng = đủ */
const problem = computed(() => {
  if (!chosen.value.length) return 'Chọn ít nhất một Trang hoặc nick.';
  if (!filled.value) return 'Viết nội dung hoặc thêm ảnh.';
  if (d.value.extras.feeling && feelingBlocked.value)
    return `${feelingBlocked.value} Hoặc bỏ cảm xúc ra.`;
  if (d.value.extras.place && placeBlocked.value)
    return `${placeBlocked.value} Bỏ vị trí ra trước.`;
  if (cookiePages.value.length && isVideo.value)
    return 'Trang dùng cookie chỉ kèm được ảnh, chưa đăng được video.';
  if (nicks.value.length && personalPosts.loadState === 'outdated')
    return 'Điện thoại chưa có phần đăng bài cho nick cá nhân. Cài bản mới, hoặc bỏ chọn nick.';
  if (nicks.value.length && auto.value) {
    if (isVideo.value) return 'Tự đăng chỉ kèm được ảnh. Bài có video hãy chọn "Nhắc mình đăng".';
    const bare = nicks.value.filter(
      (n) => !personal.accounts.find((a) => a.id === n.id)?.hasCookie
    );
    if (bare.length)
      return `${bare.map((n) => n.name).join(', ')} chưa có cookie nên không tự đăng được.`;
  }
  if (!d.value.scheduleOn) return '';
  if (!at.value) return 'Chọn ngày và giờ đăng.';
  if (at.value < props.now) return 'Giờ hẹn đã qua, chọn giờ khác.';
  return pages.value.length ? pageTimeProblem(at.value, props.now) : '';
});
const notes = computed(() => [
  ...(at.value && apiPages.value.length
    ? ['Trang API: Facebook tự đăng đúng giờ, không cần bật điện thoại.']
    : []),
  ...(at.value && cookiePages.value.length
    ? ['Trang dùng cookie: tới giờ điện thoại tự đăng, nhớ để điện thoại bật.']
    : []),
  ...(at.value && nicks.value.length
    ? [`Nick: tới giờ điện thoại ${auto.value ? 'tự đăng' : 'nhắc bạn'}, nhớ để điện thoại bật.`]
    : []),
  ...(!at.value && nicks.value.length && !auto.value
    ? ['Nick: soạn xong bạn tự bấm Đăng trên Facebook, an toàn cho nick.']
    : []),
  ...(isVideo.value && pages.value.length
    ? ['Video cần vài phút để Facebook xử lý rồi mới hiện trên Trang.']
    : []),
]);

// ---- Xem trước ----
const turnAt = ref(0);
const seen = computed(
  () => chosen.value[turnAt.value % Math.max(1, chosen.value.length)] || props.places[0]
);
const seenId = computed(() => seen.value?.id.slice(5) || '');
const seenPage = computed(() => Boolean(seen.value?.id.startsWith('page:')));
function turn(step: 1 | -1): void {
  const n = chosen.value.length;
  turnAt.value = ((turnAt.value % n) + step + n) % n;
}
const facts = computed(() => [
  { icon: Flag, label: 'Trang', value: pages.value.length },
  {
    icon: UserRound,
    label: 'Nick cá nhân',
    value: nicks.value.length
      ? `${nicks.value.length}, ${auto.value ? 'tự đăng' : 'nhắc bạn đăng'}`
      : 0,
  },
]);
const go = computed(() => {
  if (at.value) return { icon: CalendarClock, label: `Hẹn ${sayMoment(at.value)}` };
  if (nicks.value.length && !pages.value.length && !auto.value)
    return { icon: Send, label: 'Xong, sang Facebook' };
  const n = chosen.value.length;
  return { icon: Send, label: n ? `Đăng lên ${n} nơi` : 'Đăng ngay' };
});

onMounted(() => {
  // Chỉ có một Trang đăng được thì chọn sẵn luôn
  if (!props.picked.size && fb.postEnabledPages.length === 1)
    d.value.pageIds = [fb.postEnabledPages[0]!.id];
});
async function submit(): Promise<void> {
  if (problem.value || store.posting) return;
  const ok = (localStorage.getItem(RISK_KEY) || '').split(',').filter(Boolean);
  const fresh = auto.value ? nicks.value.filter((n) => !ok.includes(n.id)) : [];
  if (fresh.length) {
    const agreed = await confirm.ask({
      title: `Tự đăng bằng ${fresh.length > 1 ? `${fresh.length} nick` : `nick ${fresh[0]!.name}`}?`,
      message:
        'Facebook không cho phép công cụ tự đăng lên nick cá nhân. Nick có thể bị khoá, và mất luôn tin nhắn cùng quyền trên các Trang của nick đó.',
      detail: 'Lần đầu nên đăng thử một bài chữ ở chế độ Chỉ mình tôi.',
      confirmText: 'Tôi hiểu, cứ đăng',
      variant: 'danger',
    });
    if (!agreed) return;
    localStorage.setItem(RISK_KEY, [...ok, ...fresh.map((n) => n.id)].join(','));
  }
  store.submit(props.picked);
  emit('made');
}
</script>

<template>
  <PostCompose
    :over="!seen || seenPage ? 'Trên Trang' : 'Trên nick'"
    :place="seen?.name || 'Chưa chọn'"
    :many="chosen.length > 1"
    :facts="facts"
    :problem="problem"
    :quiet="!filled"
    :go="go.label"
    :go-icon="go.icon"
    :busy="store.posting || store.uploading"
    :short="{
      label: at ? `Hẹn ${sayMoment(at)}` : 'Đăng ngay',
      value: `${pages.length} Trang, ${nicks.length} nick`,
    }"
    @turn="turn"
    @go="submit"
  >
    <template #default="{ width }">
      <section
        v-if="!noticeClosed && pages.length"
        class="flex items-start gap-2 rounded-2xl bg-[#3a2d14] py-2.5 pr-2 pl-4 text-[13px] text-[#ffd685]"
      >
        <p class="min-w-0 flex-1">
          <b>Khách có thể chưa thấy bài đăng từ đây.</b> Khi app Facebook còn ở chế độ Phát triển,
          chỉ người có vai trò trong app thấy bài. Bật app sang Trực tiếp (Live) thì ai cũng thấy.
          <a
            :href="`https://developers.facebook.com/apps/${encodeURIComponent(fb.status?.appId || '')}/`"
            target="_blank"
            rel="noopener noreferrer"
            class="font-semibold underline"
            >Mở app trên Facebook</a
          >
        </p>
        <button
          type="button"
          class="icon-btn -my-1"
          aria-label="Đóng lưu ý"
          title="Đã bật Live, không nhắc nữa"
          @click="closeNotice"
        >
          <X class="h-4 w-4" />
        </button>
      </section>

      <FacebookWhere
        v-model:where="groupPosts.where"
        :places="places"
        :picked="picked"
        :wide="width >= 520"
        @toggle="emit('toggle', $event)"
        @all="emit('all')"
      />

      <BulkStep :n="2" title="Bài viết">
        <PostInput
          v-model="store.draft"
          v-model:uploading="store.uploading"
          :pages="pages.length > 0"
          :nicks="nicks"
          :kho="kho"
          :allow-alt="!fb.extrasOutdated"
          :feeling-blocked="feelingBlocked"
          :place-blocked="placeBlocked"
          @add="store.addFiles"
        />
      </BulkStep>

      <BulkStep :n="3" title="Khi nào đăng">
        <template #end>
          <SegTabs
            v-model="mode"
            fit
            label="Khi nào đăng"
            :tabs="MODES"
            :class="width >= 420 ? '' : 'w-full'"
          />
        </template>
        <div
          v-if="d.scheduleOn || pages.length || nicks.length"
          class="grid gap-2.5"
          :class="width >= 520 ? 'grid-cols-2' : ''"
        >
          <ChipPop
            v-if="d.scheduleOn"
            over="Ngày giờ"
            :label="at ? sayMoment(at) : 'Chưa chọn'"
            :icon="CalendarClock"
          >
            <p class="mb-2.5 font-semibold text-white">Đăng lúc nào</p>
            <DateTimeInput24 v-model="d.scheduleAt" class="field" />
          </ChipPop>
          <ChipPop
            v-else-if="pages.length"
            over="Bình luận đầu tiên của Trang"
            :label="d.firstComment.trim() || 'Không có'"
            :icon="MessageCircle"
          >
            <p class="mb-2.5 font-semibold text-white">Bình luận đầu tiên</p>
            <textarea
              v-model="d.firstComment"
              rows="3"
              placeholder="Ví dụ link đặt món, số điện thoại"
              aria-label="Bình luận đầu tiên"
              class="field resize-none"
            />
            <p class="mt-2.5 text-xs text-[#93a3b4]">
              Đăng xong Trang tự bình luận câu này. Bài hẹn giờ thì Facebook không cho.
            </p>
          </ChipPop>
          <ChipPop
            v-if="nicks.length"
            over="Bài của nick"
            :label="auto ? `Tự đăng, ${audience.toLowerCase()}` : 'Nhắc mình đăng'"
            :icon="auto ? Globe2 : Bell"
          >
            <p class="mb-2 font-semibold text-white">Đăng bằng nick cá nhân thế nào</p>
            <div class="space-y-1.5">
              <button
                v-for="w in WAYS"
                :key="w.id"
                type="button"
                role="radio"
                :aria-checked="d.mode === w.id"
                class="flex w-full cursor-pointer gap-3 rounded-xl px-3 py-2.5 text-left"
                :class="d.mode === w.id ? 'bg-(--chat-own)' : 'bg-white/5 hover:bg-white/9'"
                @click="d.mode = w.id"
              >
                <component :is="w.icon" class="mt-0.5 h-4.5 w-4.5 shrink-0" />
                <span>
                  <b class="block text-white">{{ w.label }}</b>
                  <span class="block text-[13px] leading-snug text-[#b7c4d1]">{{ w.sub }}</span>
                </span>
              </button>
            </div>
            <template v-if="auto">
              <p class="mt-3.5 mb-2 font-semibold text-white">Ai xem được bài</p>
              <div class="flex flex-wrap gap-1.5">
                <button
                  v-for="a in AUDIENCES"
                  :key="a.id"
                  type="button"
                  class="chip"
                  :class="d.audience === a.id ? 'is-on' : ''"
                  :aria-pressed="d.audience === a.id"
                  @click="d.audience = a.id"
                >
                  {{ a.label }}
                </button>
              </div>
            </template>
          </ChipPop>
        </div>
        <ul v-if="notes.length" class="space-y-0.5 text-[13px] text-[#93a3b4]">
          <li v-for="n in notes" :key="n">{{ n }}</li>
        </ul>
      </BulkStep>
    </template>

    <template #preview>
      <PostStage :empty="!filled || !seen">
        <PostPreview
          v-if="seen"
          :name="seen.name"
          :page-id="seenPage ? seenId : undefined"
          :account-id="seenId"
          :text="d.text"
          :files="d.files"
          :extras="{
            ...d.extras,
            tags: seenPage ? activeMentions(d.text, d.extras.tags) : d.friends[seenId] || [],
          }"
          :when="at ? sayMoment(at) : 'Vừa xong'"
          :audience="seenPage ? undefined : auto ? d.audience : 'FRIENDS'"
          :first-comment="seenPage && !at ? d.firstComment : ''"
        />
      </PostStage>
    </template>
  </PostCompose>
</template>
