<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, Loader2, Play, Unlink } from 'lucide-vue-next';
import ScheduleFields from '@/components/browser/ScheduleFields.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcScriptsStore } from '@/stores/pcScripts';
import { useToastStore } from '@/stores/toast';
import type { PcBrowserProfile, PcSchedule } from '@/utils/pcBrowserApi';
import { mainScriptOf, scriptNote } from '@/utils/pcSchedule';
import { scriptLook } from '@/utils/pcSteps';

/** Chọn kịch bản và giờ chạy cho một hoặc nhiều hồ sơ. */
const props = defineProps<{ profiles: PcBrowserProfile[]; workflowId?: string }>();
const emit = defineEmits<{ close: [] }>();
const browser = usePcBrowserStore();
const scripts = usePcScriptsStore();
const toast = useToastStore();

const one = computed(() => (props.profiles.length === 1 ? props.profiles[0]! : null));
const ids = computed(() => props.profiles.map((p) => p.id));
const attached = (workflowId: string) =>
  one.value?.scripts.find((s) => s.workflowId === workflowId) || null;

const picked = ref(props.workflowId || (one.value && mainScriptOf(one.value)?.workflowId) || '');
const schedule = ref<PcSchedule>(attached(picked.value)?.schedule || { kind: 'manual' });
const busy = ref<'' | 'run' | 'save' | 'drop'>('');
const TONE = {
  main: 'bg-(--chat-main)',
  good: 'bg-[#1f7a45]',
  wait: 'bg-[#8a5d10]',
  mute: 'bg-[#42525f]',
};

function pick(id: string): void {
  picked.value = id;
  const old = attached(id);
  if (old) schedule.value = old.schedule;
}
async function act(kind: 'run' | 'save' | 'drop', job: () => Promise<void>): Promise<void> {
  if (busy.value) return;
  busy.value = kind;
  try {
    await job();
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}
const who = computed(() => (one.value ? one.value.name : `${props.profiles.length} hồ sơ`));
const save = () =>
  act('save', async () => {
    await browser.assignScript(ids.value, picked.value, {
      enabled: true,
      schedule: schedule.value,
    });
    toast.success(`Đã gắn kịch bản cho ${who.value}`);
  });
const runOnce = () =>
  act('run', async () => {
    const res = await scripts.run(picked.value, ids.value);
    if (!res.started) throw new Error(res.skipped.join(', ') || 'Chưa chạy được');
    toast.success(`Đang chạy trên ${who.value}`);
    if (res.skipped.length) toast.info(`Bỏ qua: ${res.skipped.join(', ')}`);
  });
const drop = () =>
  act('drop', async () => {
    await browser.removeScript(ids.value, picked.value);
    toast.info(`Đã gỡ kịch bản khỏi ${who.value}`);
  });
</script>

<template>
  <PageDialog title="Chọn kịch bản" :sub="`Cho ${who}`" @close="emit('close')">
    <div class="space-y-4">
      <div v-if="!scripts.workflows.length" class="py-6 text-center text-[#93a3b4]">
        Chưa có kịch bản nào.
      </div>
      <div v-else class="space-y-1.5" role="radiogroup" aria-label="Kịch bản">
        <button
          v-for="w in scripts.workflows"
          :key="w.id"
          type="button"
          role="radio"
          :aria-checked="picked === w.id"
          class="side-row is-ground flex w-full items-center gap-3 px-3 py-2.5"
          :class="picked === w.id ? 'is-on' : ''"
          @click="pick(w.id)"
        >
          <span
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white"
            :class="TONE[scriptLook(w).tone]"
          >
            <component :is="scriptLook(w).icon" class="h-4.5 w-4.5" />
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-semibold">{{ w.name }}</span>
            <span class="block truncate text-[13px] text-(--dim)">
              {{ one && attached(w.id) ? scriptNote(one, attached(w.id)!) : w.description }}
            </span>
          </span>
          <span
            class="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full"
            :class="picked === w.id ? 'bg-(--chat-main) text-white' : 'border-2 border-[#5b6b7b]'"
          >
            <Check v-if="picked === w.id" class="h-3.5 w-3.5" />
          </span>
        </button>
      </div>

      <div v-if="picked">
        <h4 class="mb-2.5 font-bold text-white">Khi nào chạy</h4>
        <ScheduleFields v-model="schedule" />
      </div>
      <button
        v-if="attached(picked)"
        type="button"
        class="inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-semibold text-[#ffb4a8] hover:underline"
        :disabled="Boolean(busy)"
        @click="drop"
      >
        <Unlink class="h-4 w-4" />
        Gỡ kịch bản này khỏi hồ sơ
      </button>
    </div>
    <template #foot>
      <div class="flex gap-2.5">
        <button type="button" class="pbtn" :disabled="!picked || Boolean(busy)" @click="runOnce">
          <Loader2 v-if="busy === 'run'" class="h-4 w-4 animate-spin" />
          <Play v-else class="h-4 w-4" />
          Chạy ngay một lần
        </button>
        <button
          type="button"
          class="pbtn is-main !flex-1"
          :disabled="!picked || Boolean(busy)"
          @click="save"
        >
          <Loader2 v-if="busy === 'save'" class="h-4 w-4 animate-spin" />
          Lưu
        </button>
      </div>
    </template>
  </PageDialog>
</template>
