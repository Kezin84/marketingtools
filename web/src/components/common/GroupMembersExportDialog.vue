<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue';
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Square,
} from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import { useToastStore } from '@/stores/toast';
import { CRM_PLATFORM_NAMES } from '@/utils/crmTarget';
import {
  buildMembersTxt,
  contactFilterLabel,
  csvColumnsFor,
  DEFAULT_EXPORT_FILTER,
  exportGroupMembersFile,
  filterExportMembers,
  txtFormatHint,
  type MemberExportFilter,
  type MemberExportFormat,
} from '@/utils/exportMembers';
import { readAllPeople, type GroupPerson, type GroupPlatform } from '@/utils/groupMembers';

/** Hộp tùy chọn xuất danh sách thành viên nhóm (CSV mở Excel / TXT dán vào Chào khách). */
const props = defineProps<{
  platform: GroupPlatform;
  account: string;
  chat: string;
  groupName: string;
  people: GroupPerson[];
  shown: GroupPerson[];
  total: number;
  next: number | null;
  hidden: boolean;
  searchActive: boolean;
}>();

const emit = defineEmits<{
  close: [];
  loaded: [payload: { members: GroupPerson[]; total: number; next: number | null; hidden: boolean }];
}>();

const toast = useToastStore();

const scope = ref<'all' | 'filtered'>('all');
const format = ref<MemberExportFormat>('csv');
const filter = reactive<MemberExportFilter>({
  ...DEFAULT_EXPORT_FILTER,
  excludeBots: props.platform === 'telegram',
});

const exporting = ref(false);
const error = ref('');
const progress = ref({ loaded: 0, total: 0 });
let stopRequested = false;
let cancelled = false;

const platformLabel = computed(() => CRM_PLATFORM_NAMES[props.platform]);
const hasRoles = computed(() => props.platform === 'telegram' || props.platform === 'zalo');
const hasSelfOption = computed(
  () => props.platform === 'telegram' || props.people.some((p) => p.me)
);
const contactLabel = computed(() => contactFilterLabel(props.platform));
const columns = computed(() => csvColumnsFor(props.platform));
const txtHint = computed(() => txtFormatHint(props.platform));

const namelessCount = computed(() => props.people.filter((p) => !p.name).length);
const zaloNeedsFull = computed(
  () =>
    props.platform === 'zalo' &&
    scope.value === 'all' &&
    (!props.people.length || namelessCount.value > 0 || props.people.some((p) => p.friend === undefined))
);
const telegramNeedsMore = computed(
  () =>
    props.platform === 'telegram' &&
    scope.value === 'all' &&
    (props.searchActive || props.next !== null || !props.people.length)
);
const needsFetch = computed(
  () =>
    scope.value === 'all' &&
    (telegramNeedsMore.value || zaloNeedsFull.value || !props.people.length)
);

const previewBase = computed(() => (scope.value === 'filtered' ? props.shown : props.people));
const previewFiltered = computed(() =>
  filterExportMembers(props.platform, previewBase.value, filter)
);
const previewTxt = computed(() => buildMembersTxt(props.platform, previewFiltered.value));

const previewCountLabel = computed(() => {
  if (scope.value === 'all' && telegramNeedsMore.value) {
    if (props.total > 0) {
      return `Đang có ${previewFiltered.value.length.toLocaleString('vi-VN')} người đã lọc (sẽ kéo thêm tới ~${props.total.toLocaleString('vi-VN')} người)`;
    }
    return `Hiện có ${previewFiltered.value.length.toLocaleString('vi-VN')} người, bấm xuất sẽ kéo hết các trang còn lại`;
  }
  const n = format.value === 'txt' ? previewTxt.value.count : previewFiltered.value.length;
  return `${n.toLocaleString('vi-VN')} người sẽ được xuất`;
});

const progressPercent = computed(() => {
  const { loaded, total } = progress.value;
  if (!total || loaded <= 0) return 0;
  return Math.min(100, Math.round((loaded / total) * 100));
});

function close(): void {
  if (exporting.value) {
    cancelled = true;
    stopRequested = true;
  }
  emit('close');
}

function stopAndExportNow(): void {
  stopRequested = true;
}

onBeforeUnmount(() => {
  cancelled = true;
  stopRequested = true;
});

async function runExport(): Promise<void> {
  if (exporting.value) return;
  exporting.value = true;
  error.value = '';
  stopRequested = false;
  cancelled = false;
  progress.value = {
    loaded: scope.value === 'filtered' ? props.shown.length : props.people.length,
    total: props.total,
  };

  try {
    let rawMembers: GroupPerson[];
    let note = '';

    if (scope.value === 'filtered') {
      rawMembers = props.shown;
    } else if (!needsFetch.value) {
      rawMembers = props.people;
    } else {
      const canReuseInitial =
        props.platform !== 'zalo' && (!props.searchActive || props.platform !== 'telegram');
      const res = await readAllPeople(props.platform, props.account, props.chat, {
        initial: canReuseInitial ? props.people : undefined,
        initialTotal: canReuseInitial ? props.total : 0,
        initialNext: canReuseInitial ? props.next : 0,
        initialHidden: canReuseInitial ? props.hidden : false,
        shouldStop: () => stopRequested,
        onProgress: (info) => {
          progress.value = info;
        },
      });
      if (cancelled) return;
      rawMembers = res.members;
      note = res.note;
      if (res.members.length && !props.searchActive) {
        emit('loaded', {
          members: res.members,
          total: res.total,
          next: res.next,
          hidden: res.hidden,
        });
      }
    }

    if (cancelled) return;

    const filtered = filterExportMembers(props.platform, rawMembers, filter);
    if (!filtered.length) {
      error.value = 'Không có thành viên nào khớp bộ lọc đang chọn để xuất.';
      return;
    }

    const done = exportGroupMembersFile({
      platform: props.platform,
      groupName: props.groupName,
      members: filtered,
      format: format.value,
    });

    if (done.count === 0) {
      error.value =
        format.value === 'txt'
          ? 'Không có thành viên nào có đủ định danh (@username / SĐT / link) cho tệp TXT. Anh hãy chuyển sang xuất CSV.'
          : 'Không có dữ liệu để xuất.';
      return;
    }

    const details = [
      `Đã xuất ${done.count.toLocaleString('vi-VN')} thành viên (${done.filename})`,
      done.skipped > 0
        ? `bỏ qua ${done.skipped.toLocaleString('vi-VN')} người thiếu định danh cho TXT`
        : '',
      note,
    ]
      .filter(Boolean)
      .join(' — ');
    toast.success(details);
    emit('close');
  } catch (err) {
    if (!cancelled) {
      error.value = (err as Error).message || 'Không xuất được danh sách thành viên.';
    }
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <PageDialog
    title="Xuất danh sách thành viên"
    :sub="`${groupName} · ${platformLabel}`"
    @close="close"
  >
    <div class="space-y-4">
      <p
        v-if="hidden"
        class="flex items-start gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
      >
        <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
        <span>
          Nhóm này đang ẩn/khóa danh sách thành viên — tệp xuất chỉ gồm những người đã nhắn gần đây{{
            platform === 'telegram' ? ' và quản trị viên' : ''
          }}.
        </span>
      </p>

      <!-- Phạm vi (chỉ hiện khi đang gõ tìm kiếm) -->
      <section v-if="searchActive" class="space-y-2">
        <p class="text-xs font-semibold tracking-wide text-[#93a3b4] uppercase">Phạm vi xuất</p>
        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            class="cursor-pointer rounded-xl border px-3 py-2 text-left transition"
            :class="
              scope === 'all'
                ? 'border-(--chat-accent) bg-(--chat-accent)/15 text-white'
                : 'border-white/10 bg-[#0e1621] text-slate-300 hover:border-white/20'
            "
            :disabled="exporting"
            @click="scope = 'all'"
          >
            <span class="block text-[13px] font-semibold">Toàn bộ nhóm</span>
            <span class="block text-[11.5px] text-[#93a3b4]">
              {{ total ? `Khoảng ${total.toLocaleString('vi-VN')} người` : 'Lấy hết thành viên' }}
            </span>
          </button>
          <button
            type="button"
            class="cursor-pointer rounded-xl border px-3 py-2 text-left transition"
            :class="
              scope === 'filtered'
                ? 'border-(--chat-accent) bg-(--chat-accent)/15 text-white'
                : 'border-white/10 bg-[#0e1621] text-slate-300 hover:border-white/20'
            "
            :disabled="exporting"
            @click="scope = 'filtered'"
          >
            <span class="block text-[13px] font-semibold">Đang tìm kiếm</span>
            <span class="block text-[11.5px] text-[#93a3b4]">
              {{ shown.length.toLocaleString('vi-VN') }} người đang hiện
            </span>
          </button>
        </div>
      </section>

      <!-- Định dạng file -->
      <section class="space-y-2">
        <p class="text-xs font-semibold tracking-wide text-[#93a3b4] uppercase">Định dạng tệp</p>
        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            class="flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition"
            :class="
              format === 'csv'
                ? 'border-(--chat-accent) bg-(--chat-accent)/15 text-white'
                : 'border-white/10 bg-[#0e1621] text-slate-300 hover:border-white/20'
            "
            :disabled="exporting"
            @click="format = 'csv'"
          >
            <FileSpreadsheet class="mt-0.5 h-4.5 w-4.5 shrink-0 text-emerald-400" />
            <span class="min-w-0">
              <span class="block text-[13px] font-semibold">Excel (.csv)</span>
              <span class="block text-[11.5px] text-[#93a3b4]">Đủ cột, mở thẳng Excel</span>
            </span>
          </button>
          <button
            type="button"
            class="flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition"
            :class="
              format === 'txt'
                ? 'border-(--chat-accent) bg-(--chat-accent)/15 text-white'
                : 'border-white/10 bg-[#0e1621] text-slate-300 hover:border-white/20'
            "
            :disabled="exporting"
            @click="format = 'txt'"
          >
            <FileText class="mt-0.5 h-4.5 w-4.5 shrink-0 text-sky-400" />
            <span class="min-w-0">
              <span class="block text-[13px] font-semibold">Danh sách (.txt)</span>
              <span class="block text-[11.5px] text-[#93a3b4]">Dán nhanh vào Chào khách</span>
            </span>
          </button>
        </div>
        <p v-if="format === 'csv'" class="text-[11.5px] leading-relaxed text-[#93a3b4]">
          Cột trong tệp: <span class="text-slate-200">{{ columns.join(' · ') }}</span>
        </p>
        <p v-else class="text-[11.5px] leading-relaxed text-[#93a3b4]">
          {{ txtHint }}
          <span
            v-if="previewTxt.skipped > 0 && !telegramNeedsMore"
            class="mt-1 block text-amber-300"
          >
            {{ previewTxt.skipped.toLocaleString('vi-VN') }} người chưa có định danh phù hợp sẽ tự
            động bỏ qua trong tệp TXT.
          </span>
        </p>
      </section>

      <!-- Bộ lọc nhanh -->
      <section class="space-y-2">
        <p class="text-xs font-semibold tracking-wide text-[#93a3b4] uppercase">Bộ lọc trước khi xuất</p>
        <div class="flex flex-wrap gap-2">
          <button
            v-if="hasSelfOption"
            type="button"
            class="chip"
            :class="filter.excludeSelf ? 'is-on' : ''"
            :aria-pressed="filter.excludeSelf"
            :disabled="exporting"
            @click="filter.excludeSelf = !filter.excludeSelf"
          >
            Bỏ chính nick này
          </button>
          <button
            v-if="hasRoles"
            type="button"
            class="chip"
            :class="filter.excludeAdmins ? 'is-on' : ''"
            :aria-pressed="filter.excludeAdmins"
            :disabled="exporting"
            @click="filter.excludeAdmins = !filter.excludeAdmins"
          >
            Bỏ quản trị, trưởng nhóm
          </button>
          <button
            v-if="platform === 'telegram'"
            type="button"
            class="chip"
            :class="filter.excludeBots ? 'is-on' : ''"
            :aria-pressed="filter.excludeBots"
            :disabled="exporting"
            @click="filter.excludeBots = !filter.excludeBots"
          >
            Bỏ Bot
          </button>
          <button
            v-if="platform === 'zalo'"
            type="button"
            class="chip"
            :class="filter.excludeFriends ? 'is-on' : ''"
            :aria-pressed="filter.excludeFriends"
            :disabled="exporting"
            @click="filter.excludeFriends = !filter.excludeFriends"
          >
            Bỏ bạn bè
          </button>
          <button
            v-if="contactLabel"
            type="button"
            class="chip"
            :class="filter.onlyWithContact ? 'is-on' : ''"
            :aria-pressed="filter.onlyWithContact"
            :disabled="exporting"
            @click="filter.onlyWithContact = !filter.onlyWithContact"
          >
            {{ contactLabel }}
          </button>
        </div>
      </section>

      <!-- Ghi chú tải bổ sung -->
      <p
        v-if="!exporting && telegramNeedsMore"
        class="rounded-xl bg-white/5 px-3 py-2 text-xs text-slate-300"
      >
        Nhóm Telegram tải theo từng trang 100 người. Khi bấm xuất, hệ thống sẽ tự kéo tiếp các trang
        còn lại (tối đa 5.000 người/lần) và anh có thể bấm dừng bất cứ lúc nào để tải phần đã lấy
        được.
      </p>
      <p
        v-else-if="!exporting && zaloNeedsFull"
        class="rounded-xl bg-white/5 px-3 py-2 text-xs text-slate-300"
      >
        Khi bấm xuất, hệ thống sẽ đọc bổ sung tên còn thiếu và trạng thái bạn bè (nhóm đông có thể
        mất vài chục giây).
      </p>

      <!-- Tiến độ khi đang tải -->
      <div v-if="exporting" class="space-y-2 rounded-xl bg-[#0e1621] p-3">
        <div class="flex items-center gap-2 text-xs text-slate-200">
          <Loader2 class="h-4 w-4 shrink-0 animate-spin text-(--chat-accent)" />
          <span v-if="platform === 'telegram' && progress.total > 0">
            Đang tải {{ progress.loaded.toLocaleString('vi-VN') }} /
            {{ progress.total.toLocaleString('vi-VN') }} thành viên...
          </span>
          <span v-else-if="platform === 'telegram'">
            Đang tải {{ progress.loaded.toLocaleString('vi-VN') }} thành viên...
          </span>
          <span v-else>Đang đọc đầy đủ danh sách thành viên...</span>
        </div>
        <div
          v-if="platform === 'telegram' && progressPercent > 0"
          class="h-1.5 overflow-hidden rounded-full bg-white/10"
        >
          <div
            class="h-full rounded-full bg-(--chat-accent) transition-all duration-300"
            :style="{ width: `${progressPercent}%` }"
          />
        </div>
      </div>

      <!-- Lỗi -->
      <p
        v-if="error"
        role="alert"
        class="rounded-xl bg-rose-500/12 px-3 py-2.5 text-xs text-rose-200"
      >
        {{ error }}
      </p>
    </div>

    <template #foot>
      <div class="flex flex-wrap items-center gap-2">
        <span class="min-w-0 flex-1 truncate text-xs text-[#93a3b4]">
          {{ exporting ? 'Đang chuẩn bị tệp...' : previewCountLabel }}
        </span>
        <template v-if="exporting">
          <button
            v-if="platform === 'telegram' && progress.loaded > 0"
            type="button"
            class="pbtn"
            @click="stopAndExportNow"
          >
            <Square class="h-3.5 w-3.5" /> Dừng & xuất {{ progress.loaded.toLocaleString('vi-VN') }}
          </button>
          <button type="button" class="pbtn" @click="close">Hủy</button>
        </template>
        <template v-else>
          <button type="button" class="pbtn" @click="close">Đóng</button>
          <button type="button" class="pbtn is-main" @click="runExport">
            <Download class="h-4 w-4" /> Xuất {{ format.toUpperCase() }}
          </button>
        </template>
      </div>
    </template>
  </PageDialog>
</template>
