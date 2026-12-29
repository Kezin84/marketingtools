<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AlertTriangle,
  ChevronRight,
  Clock,
  Heart,
  Layers,
  Play,
  ShieldCheck,
  Users,
} from 'lucide-vue-next';
import ActorFace from '@/components/facebook/groupposts/ActorFace.vue';
import GroupPicker from '@/components/facebook/groupposts/GroupPicker.vue';
import GroupRoamFilterStep from '@/components/facebook/roam/GroupRoamFilterStep.vue';
import RoamInteractBox from '@/components/facebook/roam/RoamInteractBox.vue';
import RoamPreview from '@/components/facebook/roam/RoamPreview.vue';
import BulkStep from '@/components/outreach/BulkStep.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import GapBox from '@/components/posting/GapBox.vue';
import PostCompose from '@/components/posting/PostCompose.vue';
import PostStage from '@/components/posting/PostStage.vue';
import { fbIdOf } from '@/stores/groupPosts';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { groupAccKey, useGroupRoamsStore } from '@/stores/groupRoams';
import { useGroupShareDraftStore, type ShareAcc } from '@/stores/groupShareDraft';
import { useToastStore } from '@/stores/toast';
import { lineIndicesForActor } from '@/utils/commentRunApi';
import { GROUP_ROAM_LIMITS } from '@/utils/groupRoamApi';
import { khoKey } from '@/utils/kho';
import { confirmRoamRisk } from '@/utils/roamRisk';

/** Bốn bước soạn lượt dạo nhóm (luồng Chọn nhóm): chọn nhóm, lọc + đọc thử, nội dung, nhịp chạy */
const emit = defineEmits<{ made: [id: string] }>();

const SPEEDS = [
  ['Nhanh', 5, 15],
  ['Vừa', 10, 30],
  ['Chậm', 20, 45],
] as const;

const store = useGroupRoamsStore();
const accounts = useGroupShareDraftStore();
const personal = useFacebookPersonalStore();
const toast = useToastStore();

const d = computed(() => store.draft);
const reactOnly = computed(() => d.value.interact === 'react');
const hasReact = computed(() => d.value.interact === 'react' || d.value.interact === 'both');
const pickingAcc = computed(() =>
  accounts.allAccs.find((a) => store.picking && groupAccKey(a) === store.picking)
);
const kho = computed(() =>
  store.actors.map((a) => khoKey(a.acc.page ? 'page' : 'messenger', a.acc.id))
);
const actorOptions = computed(() =>
  store.actors.map((a) => ({
    key: a.key,
    name: a.acc.option.name,
    page: a.acc.page,
  }))
);

const actorReady = (acc: ShareAcc): boolean => Boolean(accounts.readerOf(acc));
function openPicker(acc: ShareAcc): void {
  if (!actorReady(acc)) {
    toast.error(
      acc.page
        ? `Trang ${acc.option.name} cần một nick quản lý đã có cookie`
        : `${acc.option.name} chưa có cookie, cần đăng nhập lại trước`
    );
    return;
  }
  store.picking = groupAccKey(acc);
}

// ---- Xem trước ở cột phải: ghép đúng câu của từng tài khoản ----
const previewIdx = ref(0);
const matchedTests = computed(() => store.testPosts.filter((p) => p.ok));
const previewSlots = computed(() => {
  if (!store.actors.length) {
    const first = store.filledLines[0] || d.value.lines[0];
    return [{ actorKey: '', actorName: 'Chưa chọn nick', line: first }];
  }
  const out: Array<{
    actorKey: string;
    actorName: string;
    line: (typeof store.filledLines)[number] | undefined;
  }> = [];
  for (const a of store.actors) {
    if (reactOnly.value) {
      out.push({ actorKey: a.key, actorName: a.acc.option.name, line: undefined });
      continue;
    }
    const pool = lineIndicesForActor(store.usableLines, a.key);
    if (!pool.length) {
      out.push({ actorKey: a.key, actorName: a.acc.option.name, line: undefined });
    } else {
      for (const idx of pool) {
        out.push({
          actorKey: a.key,
          actorName: a.acc.option.name,
          line: store.usableLines[idx]?.line,
        });
      }
    }
  }
  return out;
});
const previewCount = computed(() => Math.max(previewSlots.value.length, matchedTests.value.length));
watch(previewCount, (len) => {
  if (previewIdx.value >= len) previewIdx.value = 0;
});
function turnPreview(step: 1 | -1): void {
  const total = Math.max(1, previewCount.value);
  previewIdx.value = (previewIdx.value + step + total) % total;
}
const previewPost = computed(
  () => matchedTests.value[previewIdx.value % Math.max(1, matchedTests.value.length)]
);
const previewSlot = computed(
  () => previewSlots.value[previewIdx.value % Math.max(1, previewSlots.value.length)]!
);

// ---- Kiểm tra điều kiện bật ----
const problem = computed(() => {
  const { minMin, maxMin, perDay, reactPerDay, perGroup, fromHour, toHour } = d.value;
  if (store.loadState === 'outdated') {
    return 'Điện thoại chưa có phần Chọn nhóm. Cài gói mới trên điện thoại rồi thử lại.';
  }
  if (!store.actors.length) return 'Chọn nhóm cho ít nhất một nick hoặc Trang.';
  const bare = store.actors.find((a) => !accounts.readerOf(a.acc));
  if (bare) {
    return bare.acc.page
      ? `Trang ${bare.acc.option.name} cần một nick quản lý đã có cookie.`
      : `${bare.acc.option.name} chưa có cookie nên không chạy được.`;
  }
  const badRole = store.actors.find(
    (a) => a.acc.page && personal.managesPage(accounts.readerOf(a.acc), a.acc.id) === false
  );
  if (badRole) {
    return `Nick đang chọn không quản lý Trang ${badRole.acc.option.name}. Hãy đổi nick quản lý.`;
  }
  const noIdGroup = store.actors.flatMap((a) => a.groups).find((g) => !/^\d+$/.test(fbIdOf(g)));
  if (noIdGroup) {
    return `Nhóm ${noIdGroup.name} thiếu mã từ Facebook. Mở chọn nhóm rồi bấm Lấy nhóm mới.`;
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
  if (typeof minMin !== 'number' || typeof maxMin !== 'number') return 'Nhập đủ hai số phút nghỉ.';
  if (minMin > maxMin) return 'Phút nghỉ: số đầu phải nhỏ hơn hoặc bằng số sau.';
  if (minMin < GROUP_ROAM_LIMITS.minGap || maxMin > GROUP_ROAM_LIMITS.maxGap) {
    return `Nghỉ giữa hai lần từ ${GROUP_ROAM_LIMITS.minGap} tới ${GROUP_ROAM_LIMITS.maxGap} phút.`;
  }
  if (
    !reactOnly.value &&
    (typeof perDay !== 'number' || perDay < 1 || perDay > GROUP_ROAM_LIMITS.maxPerDay)
  ) {
    return `Mỗi nick bình luận tối đa từ 1 tới ${GROUP_ROAM_LIMITS.maxPerDay} lần một ngày.`;
  }
  if (
    hasReact.value &&
    (typeof reactPerDay !== 'number' ||
      reactPerDay < 1 ||
      reactPerDay > GROUP_ROAM_LIMITS.maxReactPerDay)
  ) {
    return `Mỗi nick thả cảm xúc tối đa từ 1 tới ${GROUP_ROAM_LIMITS.maxReactPerDay} lượt một ngày.`;
  }
  if (typeof perGroup !== 'number' || perGroup < 1 || perGroup > GROUP_ROAM_LIMITS.maxPerGroup) {
    return `Mỗi nhóm tối đa từ 1 tới ${GROUP_ROAM_LIMITS.maxPerGroup} lượt một ngày.`;
  }
  if (
    typeof fromHour !== 'number' ||
    typeof toHour !== 'number' ||
    fromHour < 0 ||
    fromHour > 23 ||
    toHour < 1 ||
    toHour > 24 ||
    toHour <= fromHour
  ) {
    return 'Khung giờ không hợp lệ, giờ kết thúc phải sau giờ bắt đầu.';
  }
  if (!d.value.editingId && store.roams.length >= GROUP_ROAM_LIMITS.maxRoams) {
    return `Tối đa ${GROUP_ROAM_LIMITS.maxRoams} lượt dạo nhóm. Xoá bớt rồi tạo mới.`;
  }
  return '';
});

const interactText = computed(() =>
  d.value.interact === 'comment'
    ? 'Chỉ bình luận'
    : d.value.interact === 'react'
      ? 'Chỉ thả cảm xúc'
      : 'Bình luận và cảm xúc'
);
const facts = computed(() => [
  { icon: Layers, label: 'Nhóm theo dõi', value: `${store.totalGroups} nhóm` },
  { icon: Users, label: 'Tài khoản chạy', value: `${store.actors.length} tài khoản` },
  { icon: Heart, label: 'Tương tác', value: interactText.value },
  { icon: Clock, label: 'Khung giờ (VN)', value: `${d.value.fromHour}h tới ${d.value.toHour}h` },
]);

async function submit(): Promise<void> {
  if (problem.value || store.sending) return;
  const nicks = store.actors.map((a) => accounts.readerOf(a.acc));
  if (!(await confirmRoamRisk(nicks))) return;
  const id = await store.submit();
  if (id) emit('made', id);
}
</script>

<template>
  <PostCompose
    over="Xem trước dạo nhóm"
    :place="previewCount > 1 ? `Mẫu ${previewIdx + 1}/${previewCount}` : ''"
    :many="previewCount > 1"
    :facts="facts"
    :problem="problem"
    :hint="d.editingId ? 'Đang sửa cấu hình, nhật ký cũ vẫn được giữ nguyên.' : ''"
    :quiet="!store.actors.length && !store.filledLines.length && store.loadState !== 'outdated'"
    :go="d.editingId ? 'Cập nhật lượt dạo' : 'Bắt đầu dạo nhóm'"
    :go-icon="Play"
    :busy="store.sending || Boolean(store.uploadingLine)"
    :short="{
      label: `${store.totalGroups} nhóm, ${store.actors.length} tài khoản`,
      value: `${d.perDay || 0}/nick, ${d.perGroup || 0}/nhóm`,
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
          Điện thoại chưa có phần Chọn nhóm. Cài gói mới lên điện thoại rồi tải lại trang.
        </p>
      </div>

      <div
        v-if="d.editingId"
        class="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-(--chat-own)/45 px-4 py-2.5 text-[13px] text-white"
      >
        <span>Đang sửa cấu hình lượt dạo nhóm (nhật ký cũ được giữ nguyên).</span>
        <button type="button" class="chip" @click="store.cancelEdit">Huỷ sửa</button>
      </div>

      <BulkStep
        :n="1"
        title="Chọn nick, Trang và nhóm đã lưu"
        sub="Bấm vào từng nick hoặc Trang để chọn các nhóm sẽ đọc bài mới"
      >
        <input
          v-model="d.name"
          type="text"
          maxlength="80"
          placeholder="Tên lượt dạo, ví dụ Dạo nhóm tìm sỉ quần áo (không bắt buộc)"
          aria-label="Tên lượt dạo nhóm"
          class="field"
        />

        <div
          v-if="accounts.allAccs.length"
          class="grid gap-2"
          :class="width >= 520 ? 'grid-cols-2' : ''"
        >
          <button
            v-for="acc in accounts.allAccs"
            :key="groupAccKey(acc)"
            type="button"
            class="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-[13px] border px-3 py-2.5 text-left transition"
            :class="[
              store.pickedOf(groupAccKey(acc)) > 0
                ? 'border-(--chat-tick)/30 bg-(--chat-own)'
                : 'border-transparent bg-[#0e1621] hover:bg-[#1f2c3a]',
              !actorReady(acc) ? 'opacity-65' : '',
            ]"
            @click="openPicker(acc)"
          >
            <ActorFace :actor="groupAccKey(acc)" :name="acc.option.name" size="sm" />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="truncate text-[13.5px] font-semibold text-white">{{
                  acc.option.name
                }}</span>
                <span class="shrink-0 rounded-md bg-white/12 px-1.5 py-0.5 text-[10.5px] font-bold">
                  {{ acc.page ? 'Trang' : 'Nick' }}
                </span>
              </div>
              <p class="mt-0.5 truncate text-xs text-[#93a3b4]">
                {{
                  !actorReady(acc)
                    ? acc.page
                      ? 'Cần nick quản lý có cookie'
                      : 'Chưa có cookie'
                    : store.pickedOf(groupAccKey(acc))
                      ? `Đã chọn ${store.pickedOf(groupAccKey(acc))} nhóm`
                      : 'Bấm để chọn nhóm'
                }}
              </p>
            </div>
            <ChevronRight class="h-4 w-4 shrink-0 text-[#93a3b4]" />
          </button>
        </div>
        <p v-else class="py-4 text-center text-[13px] text-[#93a3b4]">
          Chưa có nick cá nhân nào. Vào mục
          <RouterLink to="/facebook/personal" class="font-semibold text-(--chat-tick) underline">
            Nick cá nhân
          </RouterLink>
          để thêm nick có cookie trước.
        </p>
      </BulkStep>

      <GroupRoamFilterStep :width="width" />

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
        title="Nhịp chạy và khung giờ"
        sub="Chạy liên tục trong khung giờ Việt Nam cho tới khi bạn tạm dừng"
      >
        <div class="grid gap-2.5" :class="width >= 520 ? 'grid-cols-2' : ''">
          <GapBox
            v-model:min="d.minMin"
            v-model:max="d.maxMin"
            over="Nghỉ giữa hai lần"
            unit="phút"
            :floor="GROUP_ROAM_LIMITS.minGap"
            :speeds="SPEEDS"
            note="Nghỉ ngẫu nhiên trong khoảng này. Thấp nhất 5 phút."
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
                v-for="n in [5, 10, 15, 20]"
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
                :max="GROUP_ROAM_LIMITS.maxPerDay"
                aria-label="Số bình luận mỗi nick một ngày"
                class="field !w-20 text-center"
              />
            </div>
            <p class="mt-3 text-xs text-[#93a3b4]">
              Tính chung với Dán link, Up bài và Trả lời bình luận (trần an toàn 40 lần trong 24
              giờ).
            </p>
          </ChipPop>
          <ChipPop
            over="Mỗi nhóm một ngày"
            :label="`${d.perGroup || 0} lượt mỗi tài khoản`"
            :icon="Layers"
          >
            <p class="font-semibold text-white">
              Mỗi tài khoản tương tác tối đa mấy bài trong một nhóm
            </p>
            <div class="mt-2.5 flex flex-wrap items-center gap-1.5">
              <button
                v-for="n in [1, 2, 3, 5]"
                :key="n"
                type="button"
                class="chip"
                :class="d.perGroup === n ? 'is-on' : ''"
                @click="d.perGroup = n"
              >
                {{ n }}
              </button>
              <input
                v-model.number="d.perGroup"
                type="number"
                inputmode="numeric"
                min="1"
                :max="GROUP_ROAM_LIMITS.maxPerGroup"
                aria-label="Số lượt mỗi nhóm một ngày"
                class="field !w-20 text-center"
              />
            </div>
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
                :max="GROUP_ROAM_LIMITS.maxReactPerDay"
                aria-label="Số lượt cảm xúc mỗi nick một ngày"
                class="field !w-20 text-center"
              />
            </div>
          </ChipPop>
          <ChipPop
            over="Khung giờ chạy (giờ Việt Nam)"
            :label="`${d.fromHour} giờ tới ${d.toHour} giờ`"
            :icon="Clock"
          >
            <p class="font-semibold text-white">Chỉ chạy trong khung giờ này (giờ Việt Nam)</p>
            <div class="mt-2.5 flex items-center gap-2">
              Từ
              <input
                v-model.number="d.fromHour"
                type="number"
                inputmode="numeric"
                min="0"
                max="23"
                aria-label="Giờ bắt đầu"
                class="field !w-18 text-center"
              />
              giờ tới
              <input
                v-model.number="d.toHour"
                type="number"
                inputmode="numeric"
                min="1"
                max="24"
                aria-label="Giờ kết thúc"
                class="field !w-18 text-center"
              />
              giờ
            </div>
          </ChipPop>
        </div>
        <p class="text-[13px] text-[#93a3b4]">
          Nhóm không có bài đạt sẽ tự bỏ qua và không đọc lại trong 20 phút. Điện thoại cần bật để
          tự chạy.
        </p>
      </BulkStep>
    </template>

    <template #preview>
      <PostStage :empty="!previewPost && !store.filledLines.length && !hasReact">
        <RoamPreview
          :place-name="previewPost?.groupName || 'Nhóm đã chọn'"
          :author-name="previewPost?.authorName || 'Thành viên nhóm'"
          :created-at="previewPost?.createdAt || 0"
          :snippet="
            previewPost?.snippet || 'Bấm Đọc thử ở bước 2 để xem trước bài lọc được tại đây.'
          "
          :actor-key="previewSlot.actorKey"
          :actor-name="previewSlot.actorName"
          :interact="d.interact"
          :reactions="d.reactions"
          :comment-text="previewSlot.line?.text || ''"
          :photo-filename="previewSlot.line?.file?.filename || ''"
        />
      </PostStage>
    </template>

    <template #panel>
      <GroupPicker
        v-if="pickingAcc"
        :key="store.picking"
        :acc="pickingAcc"
        :picked-ids="d.picks[store.picking] || []"
        simple
        @update:picked-ids="store.setPicks(store.picking, $event)"
        @close="store.picking = ''"
      />
    </template>
  </PostCompose>
</template>
