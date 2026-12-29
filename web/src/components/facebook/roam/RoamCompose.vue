<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  CalendarClock,
  Clock,
  FileText,
  Heart,
  ListOrdered,
  Send,
  ShieldCheck,
  Users,
} from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import ActorFace from '@/components/facebook/groupposts/ActorFace.vue';
import PageManagerSelect from '@/components/facebook/PageManagerSelect.vue';
import RoamInteractBox from '@/components/facebook/roam/RoamInteractBox.vue';
import RoamLinksStep from '@/components/facebook/roam/RoamLinksStep.vue';
import RoamPreview from '@/components/facebook/roam/RoamPreview.vue';
import BulkStep from '@/components/outreach/BulkStep.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import NickTick from '@/components/page/NickTick.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import GapBox from '@/components/posting/GapBox.vue';
import PostCompose from '@/components/posting/PostCompose.vue';
import PostStage from '@/components/posting/PostStage.vue';
import { useCommentRunsStore, roamAccKey, type RoamDraftPost } from '@/stores/commentRuns';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useGroupShareDraftStore, type ShareAcc } from '@/stores/groupShareDraft';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import { lineIndicesForActor, planCommentTime, ROAM_LIMITS } from '@/utils/commentRunApi';
import { khoKey } from '@/utils/kho';
import { sayMoment } from '@/utils/postCalendar';
import { confirmRoamRisk } from '@/utils/roamRisk';
import { toLocalDateTimeInput } from '@/utils/time';

/** Bốn bước soạn đợt bình luận dạo và thả cảm xúc theo danh sách link bài viết */
const props = defineProps<{ now: number }>();
const emit = defineEmits<{ made: [id: string] }>();

const MAX_AHEAD = 60 * 86_400_000;
const SPEEDS = [
  ['Nhanh', 3, 8],
  ['Vừa', 5, 15],
  ['Chậm', 15, 30],
] as const;
const TIMES = [
  { id: 'now', label: 'Chạy ngay', icon: Send },
  { id: 'plan', label: 'Hẹn giờ', icon: Clock },
];

const store = useCommentRunsStore();
const accounts = useGroupShareDraftStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const toast = useToastStore();

const d = computed(() => store.draft);
const reactOnly = computed(() => d.value.interact === 'react');
const hasReact = computed(() => d.value.interact === 'react' || d.value.interact === 'both');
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

// ---- Bước 2: Chọn nick và Trang ----
const selectedSet = computed(() => new Set(d.value.actors));
const selectedPages = computed(() => store.selectedActors.filter((a) => a.acc.page));
const actorOptions = computed(() =>
  store.selectedActors.map((a) => ({
    key: a.key,
    name: a.acc.option.name,
    page: a.acc.page,
  }))
);
const kho = computed(() =>
  store.selectedActors.map((a) => khoKey(a.acc.page ? 'page' : 'messenger', a.acc.id))
);
const actorReady = (acc: ShareAcc): boolean => Boolean(accounts.readerOf(acc));
function actorSub(acc: ShareAcc): string {
  const nickId = accounts.readerOf(acc);
  if (!nickId) {
    return acc.page ? 'Cần một nick quản lý có cookie' : 'Chưa có cookie, cần đăng nhập lại';
  }
  const used = reactOnly.value ? store.reactToday[nickId] || 0 : store.today[nickId] || 0;
  const cap = reactOnly.value
    ? Number(d.value.reactPerDay) || ROAM_LIMITS.defaultReactPerDay
    : Number(d.value.perDay) || ROAM_LIMITS.defaultPerDay;
  if (acc.page) return `Trang, qua ${messenger.nickName(nickId)} (${used}/${cap} hôm nay)`;
  return used ? `Đã dùng ${used}/${cap} lượt hôm nay` : 'Chưa chạy hôm nay';
}
function flipActor(acc: ShareAcc): void {
  const key = roamAccKey(acc);
  if (!selectedSet.value.has(key) && !actorReady(acc)) {
    toast.error(
      acc.page
        ? `Trang ${acc.option.name} cần một nick quản lý đã có cookie`
        : `${acc.option.name} chưa có cookie, cần đăng nhập lại trước`
    );
    return;
  }
  store.toggleActor(key);
}
const maxPerPost = computed(() => Math.max(1, store.selectedActors.length));
watch(maxPerPost, (max) => {
  if (d.value.perPost > max) d.value.perPost = max;
});

// ---- Kiểm tra trùng lịch sử & xem trước ----
const alreadyOf = (actorKey: string, post: RoamDraftPost): boolean =>
  reactOnly.value
    ? store.hasReactedBefore(actorKey, post)
    : store.hasCommentedBefore(actorKey, post);
const duplicateJobs = computed(
  () =>
    store.jobs.filter((j) => {
      const post = store.okPosts[j.post];
      return Boolean(post && alreadyOf(j.actor, post));
    }).length
);

const previewIdx = ref(0);
const previewCount = computed(
  () => store.jobs.length || store.okPosts.length || store.selectedActors.length
);
watch(previewCount, (len) => {
  if (previewIdx.value >= len) previewIdx.value = 0;
});
function turnPreview(step: 1 | -1): void {
  const total = Math.max(1, previewCount.value);
  previewIdx.value = (previewIdx.value + step + total) % total;
}
const preview = computed(() => {
  const job = store.jobs[previewIdx.value];
  const post = job
    ? store.okPosts[job.post]
    : store.okPosts[previewIdx.value % Math.max(1, store.okPosts.length)];
  const actor = job
    ? store.selectedActors.find((a) => a.key === job.actor)
    : store.selectedActors[previewIdx.value % Math.max(1, store.selectedActors.length)];
  let line = job && job.line >= 0 ? store.usableLines[job.line]?.line : undefined;
  if (!line && !reactOnly.value && actor) {
    const pool = lineIndicesForActor(store.usableLines, actor.key);
    line = pool.length ? store.usableLines[pool[0]!]?.line : undefined;
  }
  if (!line && !reactOnly.value && !actor) {
    line = store.filledLines[0] || d.value.lines[0];
  }
  return {
    post,
    actorKey: actor?.key || '',
    actorName: actor?.acc.option.name || 'Chưa chọn nick',
    text: line?.text || '',
    photo: line?.file?.filename || '',
  };
});

// ---- Kiểm tra điều kiện chạy ----
const problem = computed(() => {
  const { minMin, maxMin, perDay, reactPerDay } = d.value;
  if (store.loadState === 'outdated') {
    return 'Điện thoại chưa có phần bình luận dạo. Cài gói mới trên điện thoại rồi thử lại.';
  }
  if (!store.okPosts.length) return 'Dán link bài viết rồi bấm Đọc link để kiểm tra bài.';
  if (!store.selectedActors.length) return 'Chọn ít nhất một nick hoặc Trang.';
  const bare = store.selectedActors.find((a) => !accounts.readerOf(a.acc));
  if (bare) {
    return bare.acc.page
      ? `Trang ${bare.acc.option.name} cần một nick quản lý đã có cookie.`
      : `${bare.acc.option.name} chưa có cookie nên không chạy được.`;
  }
  const badRole = selectedPages.value.find(
    (p) => personal.managesPage(accounts.readerOf(p.acc), p.acc.id) === false
  );
  if (badRole) {
    return `Nick đang chọn không quản lý Trang ${badRole.acc.option.name}. Hãy chọn nick khác.`;
  }
  if (!reactOnly.value && !store.filledLines.length) {
    return 'Viết ít nhất một câu bình luận hoặc thêm ảnh.';
  }
  if (
    !reactOnly.value &&
    store.hasCustomLineActors &&
    store.loadState === 'ready' &&
    !store.supportsLineActors
  ) {
    return 'Chọn câu riêng cho từng nick cần gói mới trên điện thoại. Cài gói mới rồi thử lại.';
  }
  if (!reactOnly.value && store.missingLineActor) {
    return `${store.missingLineActor.acc.option.name} chưa có câu bình luận nào`;
  }
  if (!reactOnly.value && !store.usableLines.length) {
    return 'Viết ít nhất một câu bình luận hoặc thêm ảnh.';
  }
  if (store.jobs.length > ROAM_LIMITS.maxJobs) {
    return `Quá nhiều lượt trong một đợt, tối đa ${ROAM_LIMITS.maxJobs.toLocaleString('vi-VN')} lượt.`;
  }
  if (duplicateJobs.value > 0 && duplicateJobs.value === store.jobs.length) {
    return 'Các tài khoản đã chọn đều đã tương tác hết những bài này trước đó.';
  }
  if (typeof minMin !== 'number' || typeof maxMin !== 'number') return 'Nhập đủ hai số phút nghỉ.';
  if (minMin > maxMin) return 'Phút nghỉ: số đầu phải nhỏ hơn hoặc bằng số sau.';
  if (minMin < ROAM_LIMITS.minGap || maxMin > ROAM_LIMITS.maxGap) {
    return `Nghỉ giữa hai lần từ ${ROAM_LIMITS.minGap} tới ${ROAM_LIMITS.maxGap} phút.`;
  }
  if (
    !reactOnly.value &&
    (typeof perDay !== 'number' || perDay < 1 || perDay > ROAM_LIMITS.maxPerDay)
  ) {
    return `Mỗi nick bình luận tối đa từ 1 tới ${ROAM_LIMITS.maxPerDay} lần một ngày.`;
  }
  if (
    hasReact.value &&
    (typeof reactPerDay !== 'number' || reactPerDay < 1 || reactPerDay > ROAM_LIMITS.maxReactPerDay)
  ) {
    return `Mỗi nick thả cảm xúc tối đa từ 1 tới ${ROAM_LIMITS.maxReactPerDay} lần một ngày.`;
  }
  if (!d.value.scheduleOn) return '';
  if (!at.value) return 'Chọn ngày và giờ chạy.';
  if (at.value < props.now) return 'Giờ hẹn đã qua, chọn giờ khác.';
  return at.value > props.now + MAX_AHEAD ? 'Chỉ hẹn trước được tối đa 60 ngày.' : '';
});

const hint = computed(() => {
  const parts: string[] = [];
  if (store.badPosts.length) parts.push(`${store.badPosts.length} link hỏng sẽ được bỏ qua.`);
  if (duplicateJobs.value > 0 && duplicateJobs.value < store.jobs.length) {
    parts.push(`${duplicateJobs.value} lượt trùng trước đó sẽ tự bỏ qua.`);
  }
  return parts.join(' ');
});

const estimated = computed(() =>
  planCommentTime(
    store.jobs,
    Number(d.value.minMin) || ROAM_LIMITS.defaultMinGap,
    Number(d.value.maxMin) || ROAM_LIMITS.defaultMaxGap,
    reactOnly.value
      ? Number(d.value.reactPerDay) || ROAM_LIMITS.defaultReactPerDay
      : Number(d.value.perDay) || ROAM_LIMITS.defaultPerDay
  )
);

const interactText = computed(() =>
  d.value.interact === 'comment'
    ? 'Chỉ bình luận'
    : d.value.interact === 'react'
      ? 'Chỉ thả cảm xúc'
      : 'Bình luận và cảm xúc'
);
const facts = computed(() => [
  { icon: FileText, label: 'Bài hợp lệ', value: `${store.okPosts.length} bài` },
  { icon: ListOrdered, label: 'Số lượt gửi', value: `${store.jobs.length} lượt` },
  { icon: Heart, label: 'Tương tác', value: interactText.value },
  { icon: Clock, label: 'Dự kiến xong', value: estimated.value },
]);
const go = computed(() =>
  at.value
    ? { icon: CalendarClock, label: `Hẹn ${sayMoment(at.value)}` }
    : { icon: Send, label: reactOnly.value ? 'Bắt đầu thả cảm xúc' : 'Bắt đầu bình luận' }
);

async function submit(): Promise<void> {
  if (problem.value || store.sending) return;
  const nicks = store.selectedActors.map((a) => accounts.readerOf(a.acc));
  if (!(await confirmRoamRisk(nicks))) return;
  const id = await store.submit(at.value);
  if (id) emit('made', id);
}
</script>

<template>
  <PostCompose
    over="Xem trước tương tác"
    :place="previewCount > 1 ? `Lượt ${previewIdx + 1}/${previewCount}` : ''"
    :many="previewCount > 1"
    :facts="facts"
    :problem="problem"
    :hint="hint"
    :quiet="
      !d.posts.length &&
      !d.linksText.trim() &&
      !store.filledLines.length &&
      store.loadState !== 'outdated'
    "
    :go="go.label"
    :go-icon="go.icon"
    :busy="store.sending || Boolean(store.uploadingLine)"
    :short="{
      label: `${store.okPosts.length} bài, ${store.selectedActors.length} tài khoản`,
      value: `Khoảng ${estimated}`,
    }"
    @turn="turnPreview"
    @go="submit"
  >
    <template #default="{ width }">
      <div
        v-if="store.loadState === 'outdated'"
        role="alert"
        class="flex items-start gap-2.5 rounded-2xl bg-[#8a5d10]/30 px-4 py-3 text-[13px] text-[#ffd685]"
      >
        <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
        <p class="min-w-0 flex-1">
          Điện thoại chưa có phần Bình luận dạo. Cài gói mới lên điện thoại rồi tải lại trang.
        </p>
      </div>

      <RoamLinksStep :react-only="reactOnly" />

      <BulkStep
        :n="2"
        title="Chọn nick và Trang"
        sub="Mỗi nick hoặc Trang chỉ tương tác mỗi bài đúng một lần"
      >
        <template #end>
          <ChipPop :label="`Mỗi bài ${d.perPost || 1} nick`" :icon="Users">
            <p class="font-semibold text-white">Mỗi bài mấy nick tương tác</p>
            <div class="mt-2.5 flex flex-wrap items-center gap-1.5">
              <button
                v-for="n in [1, 2, 3]"
                :key="n"
                type="button"
                class="chip"
                :class="d.perPost === n ? 'is-on' : ''"
                :disabled="n > maxPerPost"
                @click="d.perPost = n"
              >
                {{ n }}
              </button>
              <input
                v-model.number="d.perPost"
                type="number"
                inputmode="numeric"
                min="1"
                :max="maxPerPost"
                aria-label="Số nick mỗi bài"
                class="field !w-20 text-center"
              />
            </div>
          </ChipPop>
        </template>

        <div
          v-if="accounts.allAccs.length"
          class="grid gap-2"
          :class="width >= 520 ? 'grid-cols-2' : ''"
        >
          <button
            v-for="acc in accounts.allAccs"
            :key="roamAccKey(acc)"
            type="button"
            class="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-[13px] border px-3 py-2.5 text-left transition"
            :class="[
              selectedSet.has(roamAccKey(acc))
                ? 'border-(--chat-tick)/30 bg-(--chat-own)'
                : 'border-transparent bg-[#0e1621] hover:bg-[#1f2c3a]',
              !actorReady(acc) ? 'opacity-65' : '',
            ]"
            @click="flipActor(acc)"
          >
            <ActorFace :actor="roamAccKey(acc)" :name="acc.option.name" size="sm" />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="truncate text-[13.5px] font-semibold text-white">{{
                  acc.option.name
                }}</span>
                <span class="shrink-0 rounded-md bg-white/12 px-1.5 py-0.5 text-[10.5px] font-bold">
                  {{ acc.page ? 'Trang' : 'Nick' }}
                </span>
              </div>
              <p class="mt-0.5 truncate text-xs text-[#93a3b4]">{{ actorSub(acc) }}</p>
            </div>
            <NickTick
              :on="selectedSet.has(roamAccKey(acc))"
              :label="`Chọn ${acc.option.name}`"
              @flip="flipActor(acc)"
            />
          </button>
        </div>
        <p v-else class="py-4 text-center text-[13px] text-[#93a3b4]">
          Chưa có nick cá nhân nào. Vào mục
          <RouterLink to="/facebook/personal" class="font-semibold text-(--chat-tick) underline">
            Nick cá nhân
          </RouterLink>
          để thêm nick có cookie trước.
        </p>

        <div v-if="selectedPages.length && accounts.cookieNicks.length" class="space-y-2.5 pt-1">
          <div v-for="p in selectedPages" :key="p.key" class="rounded-xl bg-[#0e1621] px-3 py-2.5">
            <p class="mb-1.5 text-xs font-semibold text-[#93a3b4]">
              Nick quản lý chạy thay Trang {{ p.acc.option.name }}
            </p>
            <PageManagerSelect
              :model-value="accounts.readerOf(p.acc)"
              :page-id="p.acc.id"
              :page-name="p.acc.option.name"
              @update:model-value="accounts.setAdmin(p.acc.id, $event)"
            />
          </div>
        </div>
      </BulkStep>

      <RoamInteractBox
        v-model:interact="d.interact"
        v-model:reactions="d.reactions"
        v-model:lines="d.lines"
        :width="width"
        :kho="kho"
        :actors="actorOptions"
        :uploading-line="store.uploadingLine"
        @add-line="store.addLine"
        @remove-line="store.removeLine"
        @upload-line="store.uploadLinePhoto"
      />

      <BulkStep
        :n="4"
        title="Khi nào chạy và giới hạn"
        sub="Nghỉ ngẫu nhiên cho giống người thật, đủ giới hạn ngày sẽ tự nghỉ"
      >
        <template #end>
          <SegTabs
            v-model="time"
            fit
            label="Khi nào chạy"
            :tabs="TIMES"
            :class="width >= 420 ? '' : 'w-full'"
          />
        </template>
        <div class="grid gap-2.5" :class="width >= 520 ? 'grid-cols-2' : ''">
          <ChipPop
            v-if="d.scheduleOn"
            over="Bắt đầu lúc"
            :label="at ? sayMoment(at) : 'Chưa chọn'"
            :icon="CalendarClock"
          >
            <p class="mb-2.5 font-semibold text-white">Bắt đầu lúc nào</p>
            <DateTimeInput24 v-model="d.scheduleAt" class="field" />
          </ChipPop>
          <GapBox
            v-model:min="d.minMin"
            v-model:max="d.maxMin"
            over="Nghỉ giữa hai lần"
            unit="phút"
            :floor="ROAM_LIMITS.minGap"
            :speeds="SPEEDS"
            note="Nghỉ ngẫu nhiên trong khoảng này cho giống người thật. Thấp nhất 2 phút."
          />
          <ChipPop
            v-if="!reactOnly"
            over="Bình luận mỗi nick một ngày"
            :label="`${d.perDay || 0} bình luận`"
            :icon="ShieldCheck"
          >
            <p class="font-semibold text-white">Mỗi nick bình luận tối đa bao nhiêu lần một ngày</p>
            <div class="mt-2.5 flex flex-wrap items-center gap-1.5">
              <button
                v-for="n in [10, 15, 20, 30]"
                :key="n"
                type="button"
                class="chip"
                :class="d.perDay === n ? 'is-on' : ''"
                @click="d.perDay = n"
              >
                {{ n }}
              </button>
              <input
                v-model.number="d.perDay"
                type="number"
                inputmode="numeric"
                min="1"
                :max="ROAM_LIMITS.maxPerDay"
                aria-label="Số bình luận mỗi nick một ngày"
                class="field !w-20 text-center"
              />
            </div>
            <p class="mt-3 text-xs text-[#93a3b4]">
              Tính chung với Up bài và Trả lời bình luận, trần an toàn 40 lần trong 24 giờ.
            </p>
          </ChipPop>
          <ChipPop
            v-if="hasReact"
            over="Cảm xúc mỗi nick một ngày"
            :label="`${d.reactPerDay || 0} lượt`"
            :icon="Heart"
          >
            <p class="font-semibold text-white">
              Mỗi nick thả cảm xúc tối đa bao nhiêu lượt một ngày
            </p>
            <div class="mt-2.5 flex flex-wrap items-center gap-1.5">
              <button
                v-for="n in [5, 10, 15, 20]"
                :key="n"
                type="button"
                class="chip"
                :class="d.reactPerDay === n ? 'is-on' : ''"
                @click="d.reactPerDay = n"
              >
                {{ n }}
              </button>
              <input
                v-model.number="d.reactPerDay"
                type="number"
                inputmode="numeric"
                min="1"
                :max="ROAM_LIMITS.maxReactPerDay"
                aria-label="Số lượt cảm xúc mỗi nick một ngày"
                class="field !w-20 text-center"
              />
            </div>
            <p class="mt-3 text-xs text-[#93a3b4]">
              Tối đa 20 lượt một ngày mỗi nick, tách riêng với giới hạn bình luận.
            </p>
          </ChipPop>
        </div>
        <p class="text-[13px] text-[#93a3b4]">
          Bình luận tính chung với Up bài và Trả lời bình luận (trần 40 lần trong 24 giờ), cảm xúc
          tính riêng (tối đa 20 lượt). Điện thoại cần bật để tự chạy.
        </p>
      </BulkStep>
    </template>

    <template #preview>
      <PostStage :empty="!preview.post && !store.filledLines.length && !hasReact">
        <RoamPreview
          :place-name="preview.post?.placeName || 'Bài trên Facebook'"
          :author-name="preview.post?.authorName || ''"
          :created-at="preview.post?.createdAt || 0"
          :snippet="
            preview.post?.snippet || 'Dán link và bấm Đọc link để xem trước bài viết tại đây.'
          "
          :actor-key="preview.actorKey"
          :actor-name="preview.actorName"
          :interact="d.interact"
          :reactions="d.reactions"
          :comment-text="preview.text"
          :photo-filename="preview.photo"
        />
      </PostStage>
    </template>
  </PostCompose>
</template>
