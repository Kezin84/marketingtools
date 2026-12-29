<script setup lang="ts">
import { computed, ref } from 'vue';
import { ExternalLink, Loader2, Search, UserCheck, X } from 'lucide-vue-next';
import ActorFace from '@/components/facebook/groupposts/ActorFace.vue';
import BulkStep from '@/components/outreach/BulkStep.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import { useGroupRoamsStore } from '@/stores/groupRoams';
import { timeAgo } from '@/utils/clock';
import { GROUP_ROAM_LIMITS } from '@/utils/groupRoamApi';

/** Bước 2 của luồng Chọn nhóm: bộ lọc bài mới và nút Đọc thử (không gửi gì) */
defineProps<{ width: number }>();

const store = useGroupRoamsStore();
const d = computed(() => store.draft);

const incInput = ref('');
const excInput = ref('');
const testActorKey = ref('');
const shownLimit = ref(6);
const showSkipped = ref(true);

const HOURS = [
  [6, '6 giờ'],
  [12, '12 giờ'],
  [24, '24 giờ'],
  [48, '48 giờ'],
] as const;

const chosenTester = computed(
  () => store.actors.find((a) => a.key === testActorKey.value) || store.actors[0]
);

function addKw(kind: 'include' | 'exclude'): void {
  const src = kind === 'include' ? incInput : excInput;
  const val = src.value.trim();
  if (!val) return;
  const list = d.value[kind];
  if (!list.some((x) => x.toLowerCase() === val.toLowerCase())) {
    d.value[kind] = [...list, val];
  }
  src.value = '';
}
function removeKw(kind: 'include' | 'exclude', i: number): void {
  d.value[kind] = d.value[kind].filter((_, idx) => idx !== i);
}

const okCount = computed(() => store.testPosts.filter((p) => p.ok).length);
const skipCount = computed(() => store.testPosts.length - okCount.value);
const visiblePosts = computed(() =>
  showSkipped.value ? store.testPosts : store.testPosts.filter((p) => p.ok)
);
</script>

<template>
  <BulkStep
    :n="2"
    title="Lọc bài mới trong nhóm"
    sub="Điện thoại đọc bài mới theo chu kỳ, lọc điều kiện rồi chọn ngẫu nhiên một bài đạt"
  >
    <template #end>
      <div class="flex flex-wrap items-center gap-1.5">
        <ChipPop
          v-if="store.actors.length > 1 && chosenTester"
          :label="`Đọc thử bằng ${chosenTester.acc.option.name}`"
          :icon="UserCheck"
        >
          <template #default="{ close }">
            <p class="mb-2 text-xs font-semibold text-[#93a3b4]">
              Chọn tài khoản đọc thử (tối đa {{ GROUP_ROAM_LIMITS.maxTestGroups }} nhóm đầu)
            </p>
            <button
              v-for="a in store.actors"
              :key="a.key"
              type="button"
              class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-white/8"
              :class="chosenTester.key === a.key ? 'bg-(--chat-own) text-white' : ''"
              @click="
                testActorKey = a.key;
                close();
              "
            >
              <ActorFace :actor="a.key" :name="a.acc.option.name" size="sm" />
              <span class="truncate font-semibold">{{ a.acc.option.name }}</span>
            </button>
          </template>
        </ChipPop>
        <button
          type="button"
          class="pbtn is-main !min-h-8 !rounded-[10px] !px-3 !text-[12.5px]"
          :disabled="store.testing || !chosenTester || store.loadState === 'outdated'"
          @click="chosenTester && store.runTestRead(chosenTester.key)"
        >
          <Loader2 v-if="store.testing" class="h-3.5 w-3.5 animate-spin" />
          <Search v-else class="h-3.5 w-3.5" />
          <template v-if="store.testing && store.testProgress">
            Đang đọc {{ store.testProgress.done }}/{{ store.testProgress.total }} nhóm
          </template>
          <template v-else>Đọc thử</template>
        </button>
      </div>
    </template>

    <div class="grid gap-2.5" :class="width >= 560 ? 'grid-cols-2' : ''">
      <div class="space-y-2 rounded-[13px] bg-[#0e1621] p-3">
        <span class="block text-xs font-semibold text-[#93a3b4]">
          Từ khoá cần có (để trống là lấy hết)
        </span>
        <div v-if="d.include.length" class="flex flex-wrap gap-1.5">
          <span
            v-for="(kw, i) in d.include"
            :key="kw"
            class="inline-flex h-7 items-center gap-1 rounded-full bg-[#1877f2]/22 pr-1.5 pl-2.5 text-xs font-semibold text-[#d6e6ff]"
          >
            {{ kw }}
            <button
              type="button"
              class="flex h-4.5 w-4.5 cursor-pointer items-center justify-center rounded-full hover:bg-white/15"
              :aria-label="`Xoá từ khoá ${kw}`"
              @click="removeKw('include', i)"
            >
              <X class="h-3 w-3" />
            </button>
          </span>
        </div>
        <div class="flex gap-1.5">
          <input
            v-model="incInput"
            type="text"
            placeholder="Thêm từ khoá cần có"
            aria-label="Từ khoá cần có"
            class="field !h-8.5 !bg-[#17212b] !py-1 !text-[13px]"
            @keydown.enter.prevent="addKw('include')"
          />
          <button
            type="button"
            class="pbtn !min-h-8.5 !rounded-[10px] !px-2.5 !text-xs"
            @click="addKw('include')"
          >
            Thêm
          </button>
        </div>
      </div>

      <div class="space-y-2 rounded-[13px] bg-[#0e1621] p-3">
        <span class="block text-xs font-semibold text-[#93a3b4]">Từ khoá loại trừ</span>
        <div v-if="d.exclude.length" class="flex flex-wrap gap-1.5">
          <span
            v-for="(kw, i) in d.exclude"
            :key="kw"
            class="inline-flex h-7 items-center gap-1 rounded-full bg-[#dc2f2f]/25 pr-1.5 pl-2.5 text-xs font-semibold text-[#ffb4a8]"
          >
            {{ kw }}
            <button
              type="button"
              class="flex h-4.5 w-4.5 cursor-pointer items-center justify-center rounded-full hover:bg-white/15"
              :aria-label="`Xoá từ khoá loại trừ ${kw}`"
              @click="removeKw('exclude', i)"
            >
              <X class="h-3 w-3" />
            </button>
          </span>
        </div>
        <div class="flex gap-1.5">
          <input
            v-model="excInput"
            type="text"
            placeholder="Thêm từ khoá loại trừ"
            aria-label="Từ khoá loại trừ"
            class="field !h-8.5 !bg-[#17212b] !py-1 !text-[13px]"
            @keydown.enter.prevent="addKw('exclude')"
          />
          <button
            type="button"
            class="pbtn !min-h-8.5 !rounded-[10px] !px-2.5 !text-xs"
            @click="addKw('exclude')"
          >
            Thêm
          </button>
        </div>
      </div>
    </div>

    <div class="space-y-2.5 rounded-[13px] bg-[#0e1621] p-3">
      <span class="block text-xs font-semibold text-[#93a3b4]">Chỉ lấy bài đăng trong vòng</span>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="[h, label] in HOURS"
          :key="h"
          type="button"
          class="chip"
          :class="d.maxHours === h ? 'is-on' : ''"
          :aria-pressed="d.maxHours === h"
          @click="d.maxHours = h"
        >
          {{ label }}
        </button>
      </div>
      <div class="flex flex-wrap gap-x-5 gap-y-2 pt-1 text-[13px] text-[#c3cfda]">
        <label class="inline-flex cursor-pointer items-center gap-2">
          <input v-model="d.skipOtherActors" type="checkbox" class="h-4 w-4 accent-(--chat-main)" />
          Bỏ bài đã có tài khoản khác trong app bình luận
        </label>
        <label class="inline-flex cursor-pointer items-center gap-2">
          <input
            v-model="d.skipRecentAuthor"
            type="checkbox"
            class="h-4 w-4 accent-(--chat-main)"
          />
          Bỏ người vừa được bình luận trong 7 ngày qua
        </label>
      </div>
      <div class="pt-1">
        <label class="mb-1 block text-xs font-semibold text-[#93a3b4]" for="roamSkipAuthors">
          Bỏ qua người đăng (mỗi tên một dòng, ví dụ quản trị viên nhóm)
        </label>
        <textarea
          id="roamSkipAuthors"
          v-model="d.skipAuthorsText"
          rows="2"
          placeholder="Nhập tên người muốn bỏ qua, mỗi tên một dòng"
          class="field block min-h-14 w-full resize-y !bg-[#17212b] !py-2 !text-[13px]"
        />
      </div>
    </div>

    <p v-if="store.testError" class="text-[13px] text-[#ffb4a8]">{{ store.testError }}</p>

    <template v-if="store.testPosts.length">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <strong class="text-[13.5px] text-white">
          Kết quả đọc thử: {{ okCount }} bài đạt, {{ skipCount }} bài bị lọc
        </strong>
        <button type="button" class="chip !h-7 !text-xs" @click="showSkipped = !showSkipped">
          {{ showSkipped ? 'Chỉ xem bài đạt' : 'Xem cả bài bị lọc' }}
        </button>
      </div>
      <ul class="space-y-2">
        <li
          v-for="(p, i) in visiblePosts.slice(0, shownLimit)"
          :key="`${p.groupId}_${p.postId || i}`"
          class="flex items-start gap-2.5 rounded-[13px] border px-3 py-2.5"
          :class="
            p.ok ? 'border-transparent bg-[#0e1621]' : 'border-white/6 bg-[#0e1621]/60 opacity-80'
          "
        >
          <span
            class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
            :class="p.ok ? 'bg-[#23784a]' : 'bg-[#42525f]'"
          >
            {{ p.ok ? '✓' : '×' }}
          </span>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span class="truncate text-[13.5px] font-bold text-white">{{ p.groupName }}</span>
              <span v-if="p.authorName || p.createdAt" class="text-xs text-[#93a3b4]">
                {{
                  [p.authorName, p.createdAt ? timeAgo(p.createdAt) : ''].filter(Boolean).join(', ')
                }}
              </span>
              <span
                class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                :class="p.ok ? 'bg-[#4dcd7e]/16 text-[#4dcd7e]' : 'bg-white/10 text-[#ffc857]'"
              >
                {{ p.ok ? 'Đạt' : p.reason }}
              </span>
            </div>
            <p v-if="p.snippet" class="mt-0.5 line-clamp-2 text-[13px] break-words text-[#c3cfda]">
              {{ p.snippet }}
            </p>
          </div>
          <a
            v-if="p.url"
            :href="p.url"
            target="_blank"
            rel="noopener"
            class="icon-btn !h-8 !w-8 shrink-0"
            title="Mở bài trên Facebook"
            aria-label="Mở bài trên Facebook"
          >
            <ExternalLink class="h-3.5 w-3.5" />
          </a>
        </li>
      </ul>
      <div v-if="visiblePosts.length > shownLimit || shownLimit > 6" class="flex gap-2">
        <button
          v-if="visiblePosts.length > shownLimit"
          type="button"
          class="pbtn flex-1"
          @click="shownLimit += 12"
        >
          Xem thêm, còn {{ visiblePosts.length - shownLimit }} bài
        </button>
        <button v-if="shownLimit > 6" type="button" class="pbtn" @click="shownLimit = 6">
          Thu gọn
        </button>
      </div>
    </template>
  </BulkStep>
</template>
