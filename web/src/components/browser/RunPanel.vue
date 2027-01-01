<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Check, Loader2, Play, Save } from 'lucide-vue-next';
import ProfileFace from '@/components/browser/ProfileFace.vue';
import ScheduleFields from '@/components/browser/ScheduleFields.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcScriptsStore } from '@/stores/pcScripts';
import { useToastStore } from '@/stores/toast';
import type { PcSchedule } from '@/utils/pcBrowserApi';
import { statusOf } from '@/utils/pcProfile';
import { formatRelativeTime } from '@/utils/time';
import type { PcRunRecord } from '@/utils/pcWorkflowApi';

/** Chọn hồ sơ và giờ chạy cho kịch bản đang mở. */
const props = defineProps<{
  workflowId: string;
  /** Ghi các sửa đổi trước khi chạy, trả về false là chưa ghi được */
  before: () => Promise<boolean>;
}>();
const emit = defineEmits<{ done: [] }>();
const targets = defineModel<string[]>('targets', { required: true });
const schedule = defineModel<PcSchedule>('schedule', { required: true });
const browser = usePcBrowserStore();
const scripts = usePcScriptsStore();
const toast = useToastStore();
const busy = ref(false);

const picked = computed(() => new Set(targets.value));
const toggle = (id: string): void => {
  targets.value = picked.value.has(id)
    ? targets.value.filter((x) => x !== id)
    : [...targets.value, id];
};
watch(
  () => browser.profiles.map((p) => p.id),
  (ids) => (targets.value = targets.value.filter((id) => ids.includes(id)))
);

const RESULT: Record<PcRunRecord['result'], string> = {
  ok: 'chạy xong',
  stopped: 'dừng giữa chừng',
  login: 'nick cần đăng nhập lại',
  checkpoint: 'nick bị xác minh',
  verify: 'trang hỏi mã xác minh',
  error: 'gặp lỗi',
};
const last = computed(() => {
  const r = scripts.lastRunOf(props.workflowId);
  if (!r) return null;
  const hits = r.hitsFound ? `, khớp ${r.hitsFound} bài` : '';
  return {
    text: `${r.profileName}, ${RESULT[r.result]}${hits}, ${formatRelativeTime(r.endedAt).toLowerCase()}`,
    error: r.result === 'error' ? r.error : '',
  };
});

async function go(): Promise<void> {
  if (busy.value || !targets.value.length) return;
  busy.value = true;
  try {
    if (!(await props.before())) return;
    const id = scripts.draft?.id || props.workflowId;
    if (schedule.value.kind === 'manual') {
      const res = await scripts.run(id, targets.value);
      if (!res.started) throw new Error(res.skipped.join(', ') || 'Chưa chạy được');
      toast.success(`Đang chạy trên ${res.started} hồ sơ`);
      if (res.skipped.length) toast.info(`Bỏ qua: ${res.skipped.join(', ')}`);
    } else {
      await browser.assignScript(targets.value, id, {
        enabled: true,
        schedule: schedule.value,
      });
      toast.success(`Đã lưu lịch cho ${targets.value.length} hồ sơ`);
    }
    emit('done');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
async function setWindow(visible: boolean): Promise<void> {
  try {
    await browser.saveSettings({ headless: !visible });
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
      <section>
        <h3 class="mb-2.5 font-bold text-white">Chạy trên hồ sơ nào</h3>
        <p v-if="!browser.profiles.length" class="text-[13px] text-[#93a3b4]">
          Chưa có hồ sơ nào, hãy thêm ở mục Hồ sơ.
        </p>
        <div class="-mx-2 space-y-0.5">
          <button
            v-for="p in browser.profiles"
            :key="p.id"
            type="button"
            role="checkbox"
            :aria-checked="picked.has(p.id)"
            class="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-white/5"
            @click="toggle(p.id)"
          >
            <span
              class="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full"
              :class="
                picked.has(p.id) ? 'bg-(--chat-main) text-white' : 'border-2 border-[#5b6b7b]'
              "
            >
              <Check v-if="picked.has(p.id)" class="h-3.5 w-3.5" />
            </span>
            <ProfileFace :profile="p" size="sm" />
            <span class="min-w-0 flex-1 truncate font-medium text-white">{{ p.name }}</span>
            <span
              v-if="['checkpoint', 'login_required'].includes(p.status)"
              class="shrink-0 text-xs text-[#ffc857]"
              >{{ statusOf(p).label }}</span
            >
          </button>
        </div>
      </section>
      <section>
        <h3 class="mb-2.5 font-bold text-white">Khi nào chạy</h3>
        <ScheduleFields v-model="schedule" once-label="Một lần" />
      </section>
      <div class="flex items-center justify-between gap-3">
        <span>
          Hiện cửa sổ trên PC
          <span class="block text-xs text-[#93a3b4]">Áp dụng cho mọi kịch bản</span>
        </span>
        <SwitchToggle
          :model-value="!browser.settings?.headless"
          label="Hiện cửa sổ trên PC"
          @update:model-value="setWindow"
        />
      </div>
    </div>
    <footer class="shrink-0 space-y-2.5 p-4 pt-2">
      <p v-if="last" class="text-[13px] text-[#93a3b4]">
        Lần gần nhất: {{ last.text }}
        <span v-if="last.error" class="line-clamp-2 text-[#ff9d8f]">{{ last.error }}</span>
      </p>
      <button
        type="button"
        class="pbtn is-main w-full !min-h-11"
        :disabled="busy || !targets.length"
        @click="go"
      >
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        <component :is="schedule.kind === 'manual' ? Play : Save" v-else class="h-4 w-4" />
        {{
          !targets.length
            ? 'Chọn hồ sơ để chạy'
            : schedule.kind === 'manual'
              ? `Chạy ${targets.length} hồ sơ`
              : `Lưu lịch cho ${targets.length} hồ sơ`
        }}
      </button>
    </footer>
  </div>
</template>
