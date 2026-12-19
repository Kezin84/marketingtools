<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  BookmarkPlus,
  CalendarClock,
  Check,
  Clock,
  FileText,
  Loader2,
  Plus,
  Repeat,
  Send,
  Trash2,
  X,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import TelegramPreview from '@/components/composer/TelegramPreview.vue';
import { useAccountsStore } from '@/stores/accounts';
import { computeClientNextRunAt, useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type { CampaignTarget, MediaAttachment, PostTemplateDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { toLocalDateTimeInput } from '@/utils/time';

const accountsStore = useAccountsStore();
const schedulesStore = useSchedulesStore();
const toast = useToastStore();

// Post content state
const html = ref('');
const attachments = ref<MediaAttachment[]>([]);
const linkPreview = ref(true);
const silent = ref(false);
const invertMedia = ref(false);

// Target builder state
const pickerAccountId = ref('');
const pickerDialogId = ref('');
const pickerTopicId = ref<number | null>(null);
const dialogSearch = ref('');
const dialogFolderFilter = ref<'all' | 'main' | 'archived'>('all');
const targets = ref<CampaignTarget[]>([]);

// Dispatch mode: now | native_schedule | recurring_campaign
const dispatchMode = ref<'now' | 'native_schedule' | 'recurring_campaign'>('native_schedule');
const nativeDateTime = ref(toLocalDateTimeInput(new Date(Date.now() + 30 * 60_000)));
const nativeRepeatSec = ref<number>(0);

// Recurring campaign fields
const campaignName = ref('');
const recurringType = ref<'daily' | 'weekly' | 'interval' | 'once_multi'>('daily');
const timeOfDay = ref('08:30');
const daysOfWeek = ref<number[]>([1, 2, 3, 4, 5]);
const intervalMinutes = ref(120);
const onceMultiDateTime = ref(toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000)));
const delayMinSec = ref(15);
const delayMaxSec = ref(45);

// Templates
const templateTitle = ref('');
const templateCategory = ref('Menu / Giới thiệu');
const showSaveTemplate = ref(false);
const submitting = ref(false);

const weekDays = [
  { val: 1, label: 'T2' },
  { val: 2, label: 'T3' },
  { val: 3, label: 'T4' },
  { val: 4, label: 'T5' },
  { val: 5, label: 'T6' },
  { val: 6, label: 'T7' },
  { val: 0, label: 'CN' },
];

watch(
  () => accountsStore.accounts,
  (list) => {
    if (!pickerAccountId.value && list.length > 0) {
      const first = list.find((a) => a.status === 'online') || list[0];
      pickerAccountId.value = first.id;
      accountsStore.watchDialogs(first.id);
    }
  },
  { immediate: true }
);

watch(pickerAccountId, (accId) => {
  pickerDialogId.value = '';
  pickerTopicId.value = null;
  if (accId) {
    accountsStore.watchDialogs(accId);
  }
});

const selectedAccount = computed(() => accountsStore.getAccountById(pickerAccountId.value));
const accountDialogs = computed(() => {
  const list = accountsStore.dialogsByAccount[pickerAccountId.value] || [];
  const q = dialogSearch.value.trim().toLowerCase();
  return list
    .filter((d) => {
      if (d.canSendMessages === false) return false;
      if (dialogFolderFilter.value === 'main' && d.archived) return false;
      if (dialogFolderFilter.value === 'archived' && !d.archived) return false;
      if (q && !d.title.toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinDiff !== 0) return pinDiff;
      return (b.lastMessageAt || 0) - (a.lastMessageAt || 0);
    });
});

const selectedDialog = computed(() =>
  accountDialogs.value.find((d) => d.id === pickerDialogId.value) || null
);

watch(selectedDialog, (dlg) => {
  pickerTopicId.value = dlg?.isForum && dlg.topics.length > 0 ? dlg.topics[0].id : null;
});

const previewSender = computed(() => {
  const accId = targets.value[0]?.accountId || pickerAccountId.value;
  return accountsStore.getAccountById(accId);
});

const previewScheduleLabel = computed(() => {
  if (dispatchMode.value === 'native_schedule' && nativeDateTime.value) {
    return `${nativeDateTime.value.replace('T', ' ')} (Telegram Native)`;
  }
  if (dispatchMode.value === 'recurring_campaign') {
    if (recurringType.value === 'daily') return `Hàng ngày lúc ${timeOfDay.value}`;
    if (recurringType.value === 'weekly') return `Theo tuần lúc ${timeOfDay.value}`;
    if (recurringType.value === 'interval') return `Mỗi ${intervalMinutes.value} phút`;
    return `${onceMultiDateTime.value.replace('T', ' ')} (Đa nhóm)`;
  }
  return null;
});

function addTarget() {
  if (!pickerAccountId.value || !selectedDialog.value) return;
  const topic = selectedDialog.value.topics.find((t) => t.id === pickerTopicId.value);
  const exists = targets.value.some(
    (t) =>
      t.accountId === pickerAccountId.value &&
      t.chatId === selectedDialog.value!.id &&
      (t.topMsgId || null) === (pickerTopicId.value || null)
  );
  if (exists) {
    toast.info('Nhóm/topic này đã có trong danh sách đích.');
    return;
  }

  targets.value.push({
    accountId: pickerAccountId.value,
    chatId: selectedDialog.value.id,
    chatTitle: selectedDialog.value.title,
    topMsgId: pickerTopicId.value ?? null,
    topicTitle: topic?.title || null,
  });
}

function removeTarget(idx: number) {
  targets.value.splice(idx, 1);
}

function toggleDay(day: number) {
  if (daysOfWeek.value.includes(day)) {
    daysOfWeek.value = daysOfWeek.value.filter((d) => d !== day);
  } else {
    daysOfWeek.value = [...daysOfWeek.value, day];
  }
}

function resolveEffectiveTargets(): CampaignTarget[] {
  if (targets.value.length > 0) return targets.value;
  if (pickerAccountId.value && selectedDialog.value) {
    const topic = selectedDialog.value.topics.find((t) => t.id === pickerTopicId.value);
    return [
      {
        accountId: pickerAccountId.value,
        chatId: selectedDialog.value.id,
        chatTitle: selectedDialog.value.title,
        topMsgId: pickerTopicId.value ?? null,
        topicTitle: topic?.title || null,
      },
    ];
  }
  return [];
}

async function handleSubmit() {
  const effectiveTargets = resolveEffectiveTargets();
  if (effectiveTargets.length === 0) {
    toast.error('Hãy chọn ít nhất 1 tài khoản & nhóm đích.');
    return;
  }
  if (!html.value.trim() && attachments.value.length === 0) {
    toast.error('Hãy nhập nội dung bài viết hoặc đính kèm ảnh/video.');
    return;
  }

  submitting.value = true;
  try {
    if (dispatchMode.value === 'recurring_campaign') {
      const nextRunAt = computeClientNextRunAt({
        mode: recurringType.value,
        onceDateTimeIso: onceMultiDateTime.value,
        timeOfDay: timeOfDay.value,
        daysOfWeek: daysOfWeek.value,
        intervalMinutes: intervalMinutes.value,
      });

      await schedulesStore.saveCampaign({
        name:
          campaignName.value.trim() ||
          `Lịch ${effectiveTargets[0].chatTitle}${effectiveTargets.length > 1 ? ` (+${effectiveTargets.length - 1})` : ''}`,
        mode: recurringType.value,
        enabled: true,
        html: html.value,
        attachments: attachments.value,
        linkPreview: linkPreview.value,
        silent: silent.value,
        invertMedia: invertMedia.value,
        targets: effectiveTargets,
        timeOfDay: timeOfDay.value,
        daysOfWeek: daysOfWeek.value,
        intervalMinutes: intervalMinutes.value,
        timezone: 'Asia/Ho_Chi_Minh',
        delayMinSec: Math.max(2, Number(delayMinSec.value || 10)),
        delayMaxSec: Math.max(Number(delayMinSec.value || 10), Number(delayMaxSec.value || 30)),
        nextRunAt,
      });
      toast.success('Đã tạo lịch định kỳ / đa nhóm thành công! Xem và quản lý trong mục Lịch hẹn bài.');
      return;
    }

    // Immediate send OR Native Telegram Schedule (1-time)
    let scheduleUnix: number | null = null;
    if (dispatchMode.value === 'native_schedule') {
      const ms = new Date(nativeDateTime.value).getTime();
      if (!Number.isFinite(ms) || ms <= Date.now() + 20_000) {
        toast.error('Thời gian hẹn giờ phải lớn hơn hiện tại ít nhất 1 phút.');
        return;
      }
      scheduleUnix = Math.floor(ms / 1000);
    }

    let okCount = 0;
    const errors: string[] = [];
    for (const target of effectiveTargets) {
      try {
        await dispatchWorkerCommand(
          'send_post',
          {
            chatId: target.chatId,
            chatTitle: target.chatTitle,
            html: html.value,
            attachments: attachments.value,
            linkPreview: linkPreview.value,
            silent: silent.value,
            invertMedia: invertMedia.value,
            topMsgId: target.topMsgId ?? null,
            scheduleDate: scheduleUnix,
            scheduleRepeatPeriod:
              scheduleUnix && nativeRepeatSec.value > 0 ? nativeRepeatSec.value : null,
          },
          target.accountId
        );
        okCount++;
      } catch (err) {
        errors.push(`${target.chatTitle}: ${(err as Error).message}`);
      }
    }

    if (okCount > 0) {
      toast.success(
        scheduleUnix
          ? `Đã đẩy ${okCount}/${effectiveTargets.length} bài hẹn giờ trực tiếp lên server Telegram!`
          : `Đã đăng thành công ${okCount}/${effectiveTargets.length} bài!`
      );
    }
    if (errors.length > 0) {
      toast.error(errors.join(' | '));
    }
  } finally {
    submitting.value = false;
  }
}

async function saveAsTemplate() {
  if (!templateTitle.value.trim()) {
    toast.error('Hãy nhập tên mẫu bài.');
    return;
  }
  await schedulesStore.saveTemplate({
    title: templateTitle.value.trim(),
    category: templateCategory.value.trim() || 'Chung',
    html: html.value,
    attachments: attachments.value,
    linkPreview: linkPreview.value,
    silent: silent.value,
    invertMedia: invertMedia.value,
  });
  templateTitle.value = '';
  showSaveTemplate.value = false;
  toast.success('Đã lưu mẫu bài viết.');
}

function loadTemplate(tpl: PostTemplateDoc) {
  html.value = tpl.html;
  attachments.value = [...(tpl.attachments || [])];
  linkPreview.value = tpl.linkPreview !== false;
  silent.value = Boolean(tpl.silent);
  invertMedia.value = Boolean(tpl.invertMedia);
  toast.info(`Đã nạp mẫu "${tpl.title}"`);
}
</script>

<template>
  <div class="h-screen overflow-y-auto bg-slate-950 p-6">
    <div class="mx-auto max-w-7xl space-y-6">
      <!-- Page Header -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="text-xl font-bold text-white">Soạn bài & Lên lịch chuẩn Telegram</h1>
          <p class="mt-0.5 text-xs text-slate-400">
            Hỗ trợ định dạng MTProto đầy đủ, Album 10 ảnh/video, chọn Topic, đẩy Native Schedule hoặc lập lịch định kỳ.
          </p>
        </div>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
          @click="showSaveTemplate = !showSaveTemplate"
        >
          <BookmarkPlus class="h-4 w-4 text-sky-400" />
          <span>Lưu thành bài mẫu</span>
        </button>
      </div>

      <!-- Save Template Drawer -->
      <div
        v-if="showSaveTemplate"
        class="flex flex-wrap items-center gap-2.5 rounded-2xl border border-sky-500/30 bg-sky-500/5 p-4 text-xs"
      >
        <input
          v-model="templateTitle"
          type="text"
          placeholder="Tên mẫu bài (VD: Menu trưa SA Kitchen)"
          class="min-w-64 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
        />
        <input
          v-model="templateCategory"
          type="text"
          placeholder="Danh mục"
          class="w-44 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
        />
        <button
          type="button"
          class="rounded-xl bg-sky-500 px-4 py-2 font-semibold text-white hover:bg-sky-400"
          @click="saveAsTemplate"
        >
          Lưu mẫu
        </button>
      </div>

      <div class="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <!-- Left Column: Editor + Targets + Schedule Controls -->
        <div class="space-y-5 lg:col-span-7">
          <TelegramEditor
            v-model="html"
            v-model:attachments="attachments"
            :is-premium="Boolean(previewSender?.isPremium)"
          />

          <!-- Post Options -->
          <div class="flex flex-wrap gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 px-4 py-3 text-xs text-slate-300">
            <label class="flex cursor-pointer items-center gap-2">
              <input v-model="linkPreview" type="checkbox" class="accent-sky-500" />
              <span>Hiển thị Link Preview</span>
            </label>
            <label class="flex cursor-pointer items-center gap-2">
              <input v-model="silent" type="checkbox" class="accent-sky-500" />
              <span>Gửi im lặng (không chuông)</span>
            </label>
            <label class="flex cursor-pointer items-center gap-2">
              <input v-model="invertMedia" type="checkbox" class="accent-sky-500" />
              <span>Đặt ảnh xuống dưới chữ (Invert Media)</span>
            </label>
          </div>

          <!-- Target Picker -->
          <div class="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-xs font-bold tracking-wide text-slate-200 uppercase">
                1. Chọn Tài khoản & Nhóm nhận bài
              </h3>
              <div class="flex rounded-lg bg-slate-950 p-0.5 text-[11px] font-semibold">
                <button
                  v-for="f in [
                    { id: 'all', label: 'Tất cả' },
                    { id: 'main', label: 'Bên ngoài' },
                    { id: 'archived', label: 'Archive' },
                  ]"
                  :key="f.id"
                  type="button"
                  class="rounded-md px-2.5 py-0.5 transition"
                  :class="
                    dialogFolderFilter === f.id
                      ? 'bg-sky-500 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  "
                  @click="dialogFolderFilter = f.id as typeof dialogFolderFilter"
                >
                  {{ f.label }}
                </button>
              </div>
            </div>
            <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label class="mb-1 block text-[11px] text-slate-400">Tài khoản đăng</label>
                <select
                  v-model="pickerAccountId"
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                >
                  <option v-for="acc in accountsStore.accounts" :key="acc.id" :value="acc.id">
                    {{ acc.nick }} ({{ acc.status === 'online' ? 'Online' : acc.status }})
                  </option>
                </select>
              </div>
              <div>
                <label class="mb-1 block text-[11px] text-slate-400">Lọc nhanh tên nhóm</label>
                <input
                  v-model="dialogSearch"
                  type="text"
                  placeholder="Gõ tên nhóm cần tìm..."
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div class="flex flex-wrap items-end gap-2.5">
              <div class="min-w-56 flex-1">
                <label class="mb-1 block text-[11px] text-slate-400">
                  Nhóm / Kênh ({{ accountDialogs.length }} nhóm có quyền đăng)
                </label>
                <select
                  v-model="pickerDialogId"
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                >
                  <option value="">-- Chọn nhóm / kênh --</option>
                  <option v-for="dlg in accountDialogs" :key="dlg.id" :value="dlg.id">
                    {{ dlg.pinned ? '📌 ' : '' }}{{ dlg.archived ? '[Archive] ' : '' }}{{ dlg.title }} ({{ dlg.type }}{{ dlg.isForum ? ' · Forum' : '' }})
                  </option>
                </select>
              </div>

              <div v-if="selectedDialog?.isForum && selectedDialog.topics.length > 0" class="w-48">
                <label class="mb-1 block text-[11px] text-slate-400">Chủ đề (Forum Topic)</label>
                <select
                  v-model="pickerTopicId"
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                >
                  <option v-for="t in selectedDialog.topics" :key="t.id" :value="t.id">
                    # {{ t.title }}
                  </option>
                </select>
              </div>

              <button
                type="button"
                class="flex items-center gap-1 rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-semibold text-sky-300 ring-1 ring-slate-700 hover:bg-slate-700 disabled:opacity-40"
                :disabled="!selectedDialog"
                @click="addTarget"
              >
                <Plus class="h-3.5 w-3.5" />
                <span>Thêm đích</span>
              </button>
            </div>

            <!-- Selected Targets Chips -->
            <div v-if="targets.length > 0" class="flex flex-wrap gap-2 pt-1">
              <div
                v-for="(t, idx) in targets"
                :key="`${t.accountId}-${t.chatId}-${t.topMsgId}`"
                class="flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 py-1 pr-2 pl-1.5 text-xs text-sky-200"
              >
                <TelegramAvatar
                  :account-id="t.accountId"
                  :entity-id="t.chatId"
                  :name="t.chatTitle"
                  :fallback-color="accountsStore.getAccountById(t.accountId)?.color"
                  size="xs"
                />
                <span class="font-semibold">{{ accountsStore.getAccountById(t.accountId)?.nick }}</span>
                <span class="text-slate-400">→</span>
                <span>{{ t.chatTitle }}</span>
                <span v-if="t.topicTitle" class="text-sky-400">#{{ t.topicTitle }}</span>
                <button
                  type="button"
                  class="ml-1 rounded-full p-0.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                  @click="removeTarget(idx)"
                >
                  <X class="h-3 w-3" />
                </button>
              </div>
            </div>
            <p v-else class="text-[11px] text-slate-500">
              Bạn có thể bấm <b>+ Thêm đích</b> để gộp nhiều nhóm / nhiều acc cùng lúc, hoặc chỉ chọn 1 nhóm ở trên rồi bấm gửi luôn.
            </p>
          </div>

          <!-- Mode Selector -->
          <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <h3 class="text-xs font-bold tracking-wide text-slate-200 uppercase">
              2. Chế độ đăng / Hẹn giờ
            </h3>

            <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                class="flex items-center gap-2 rounded-xl border p-3 text-left text-xs transition"
                :class="
                  dispatchMode === 'native_schedule'
                    ? 'border-sky-500 bg-sky-500/15 text-white'
                    : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                "
                @click="dispatchMode = 'native_schedule'"
              >
                <Clock class="h-4 w-4 shrink-0 text-sky-400" />
                <div>
                  <p class="font-semibold">Telegram Native</p>
                  <p class="text-[10px] opacity-80">Tắt máy bài vẫn tự lên</p>
                </div>
              </button>

              <button
                type="button"
                class="flex items-center gap-2 rounded-xl border p-3 text-left text-xs transition"
                :class="
                  dispatchMode === 'recurring_campaign'
                    ? 'border-sky-500 bg-sky-500/15 text-white'
                    : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                "
                @click="dispatchMode = 'recurring_campaign'"
              >
                <Repeat class="h-4 w-4 shrink-0 text-emerald-400" />
                <div>
                  <p class="font-semibold">Lịch lặp / Đa nhóm</p>
                  <p class="text-[10px] opacity-80">Hàng ngày, tuần, giãn cách</p>
                </div>
              </button>

              <button
                type="button"
                class="flex items-center gap-2 rounded-xl border p-3 text-left text-xs transition"
                :class="
                  dispatchMode === 'now'
                    ? 'border-sky-500 bg-sky-500/15 text-white'
                    : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                "
                @click="dispatchMode = 'now'"
              >
                <Send class="h-4 w-4 shrink-0 text-amber-400" />
                <div>
                  <p class="font-semibold">Đăng ngay</p>
                  <p class="text-[10px] opacity-80">Gửi tức thì ngay lập tức</p>
                </div>
              </button>
            </div>

            <!-- Sub-form: Native Schedule -->
            <div v-if="dispatchMode === 'native_schedule'" class="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <div>
                <label class="mb-1 block text-slate-400">Ngày & Giờ đăng (giờ máy tính của bạn)</label>
                <input
                  v-model="nativeDateTime"
                  type="datetime-local"
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label class="mb-1 block text-slate-400">Lặp lại Native Telegram (tuỳ chọn)</label>
                <select
                  v-model.number="nativeRepeatSec"
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                >
                  <option :value="0">Không lặp (chỉ đăng 1 lần)</option>
                  <option :value="86400">Mỗi 24 giờ (Native)</option>
                  <option :value="604800">Mỗi 7 ngày (Native)</option>
                </select>
              </div>
            </div>

            <!-- Sub-form: Recurring / Multi-group Campaign -->
            <div v-if="dispatchMode === 'recurring_campaign'" class="space-y-3 text-xs">
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label class="mb-1 block text-slate-400">Tên lịch hẹn</label>
                  <input
                    v-model="campaignName"
                    type="text"
                    placeholder="VD: Đăng menu sáng các nhóm chợ"
                    class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </div>
                <div>
                  <label class="mb-1 block text-slate-400">Kiểu lịch</label>
                  <select
                    v-model="recurringType"
                    class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  >
                    <option value="daily">Lặp hàng ngày theo khung giờ</option>
                    <option value="weekly">Lặp theo thứ trong tuần</option>
                    <option value="interval">Lặp định kỳ mỗi X phút</option>
                    <option value="once_multi">Hẹn 1 lần (nhiều nhóm có giãn cách)</option>
                  </select>
                </div>
              </div>

              <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div v-if="recurringType === 'daily' || recurringType === 'weekly'">
                  <label class="mb-1 block text-slate-400">Giờ đăng (VN UTC+7)</label>
                  <input
                    v-model="timeOfDay"
                    type="time"
                    class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </div>
                <div v-else-if="recurringType === 'interval'">
                  <label class="mb-1 block text-slate-400">Lặp lại mỗi (phút)</label>
                  <input
                    v-model.number="intervalMinutes"
                    type="number"
                    min="5"
                    class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </div>
                <div v-else>
                  <label class="mb-1 block text-slate-400">Ngày & Giờ chạy</label>
                  <input
                    v-model="onceMultiDateTime"
                    type="datetime-local"
                    class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </div>

                <div>
                  <label class="mb-1 block text-slate-400">Giãn cách tối thiểu (giây)</label>
                  <input
                    v-model.number="delayMinSec"
                    type="number"
                    min="2"
                    class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </div>
                <div>
                  <label class="mb-1 block text-slate-400">Giãn cách tối đa (giây)</label>
                  <input
                    v-model.number="delayMaxSec"
                    type="number"
                    min="2"
                    class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </div>
              </div>

              <div v-if="recurringType === 'weekly'">
                <label class="mb-1.5 block text-slate-400">Chọn các ngày trong tuần</label>
                <div class="flex flex-wrap gap-1.5">
                  <button
                    v-for="d in weekDays"
                    :key="d.val"
                    type="button"
                    class="rounded-lg px-3 py-1.5 font-semibold transition"
                    :class="
                      daysOfWeek.includes(d.val)
                        ? 'bg-sky-500 text-white'
                        : 'bg-slate-800 text-slate-400 hover:text-white'
                    "
                    @click="toggleDay(d.val)"
                  >
                    {{ d.label }}
                  </button>
                </div>
              </div>
            </div>

            <!-- Action Button -->
            <button
              type="button"
              :disabled="submitting"
              class="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 py-3 text-sm font-bold text-white shadow-lg shadow-sky-500/20 transition hover:bg-sky-400 disabled:opacity-50"
              @click="handleSubmit"
            >
              <Loader2 v-if="submitting" class="h-4 w-4 animate-spin" />
              <CalendarClock v-else-if="dispatchMode !== 'now'" class="h-4 w-4" />
              <Send v-else class="h-4 w-4" />
              <span v-if="dispatchMode === 'now'">Đăng bài ngay</span>
              <span v-else-if="dispatchMode === 'native_schedule'">
                Đẩy lịch hẹn lên Telegram (Native Schedule)
              </span>
              <span v-else>Lưu & Kích hoạt lịch định kỳ</span>
            </button>
          </div>
        </div>

        <!-- Right Column: Live Telegram Preview + Templates -->
        <div class="space-y-5 lg:col-span-5">
          <TelegramPreview
            :html="html"
            :attachments="attachments"
            :sender-name="previewSender?.nick"
            :sender-color="previewSender?.color"
            :link-preview="linkPreview"
            :invert-media="invertMedia"
            :scheduled-label="previewScheduleLabel"
          />

          <!-- Saved Post Templates -->
          <div class="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div class="mb-3 flex items-center justify-between">
              <div class="flex items-center gap-2">
                <FileText class="h-4 w-4 text-sky-400" />
                <h3 class="text-xs font-bold tracking-wide text-slate-200 uppercase">
                  Kho bài mẫu ({{ schedulesStore.templates.length }})
                </h3>
              </div>
            </div>

            <div
              v-if="schedulesStore.templates.length === 0"
              class="rounded-xl border border-dashed border-slate-800 py-6 text-center text-xs text-slate-500"
            >
              Chưa có mẫu bài nào. Bấm <b>Lưu thành bài mẫu</b> ở góc trên để lưu dùng lại.
            </div>

            <div v-else class="max-h-72 space-y-2 overflow-y-auto">
              <div
                v-for="tpl in schedulesStore.templates"
                :key="tpl.id"
                class="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-xs"
              >
                <div class="min-w-0 flex-1">
                  <p class="truncate font-semibold text-slate-100">{{ tpl.title }}</p>
                  <p class="text-[11px] text-slate-500">
                    {{ tpl.category }} · {{ tpl.attachments?.length || 0 }} media
                  </p>
                </div>
                <button
                  type="button"
                  class="flex items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/25"
                  @click="loadTemplate(tpl)"
                >
                  <Check class="h-3 w-3" />
                  <span>Dùng</span>
                </button>
                <button
                  type="button"
                  class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                  @click="schedulesStore.deleteTemplate(tpl.id)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
