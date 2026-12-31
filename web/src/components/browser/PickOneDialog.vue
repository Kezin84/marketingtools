<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, Loader2 } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import type { PcBrowserProfile } from '@/utils/pcBrowserApi';

/** Đổi nhanh proxy hoặc nhóm cho một hay nhiều hồ sơ. */
const props = defineProps<{ kind: 'proxy' | 'group'; profiles: PcBrowserProfile[] }>();
const emit = defineEmits<{ close: [] }>();
const store = usePcBrowserStore();
const toast = useToastStore();

const same = (get: (p: PcBrowserProfile) => string): string | null => {
  const all = new Set(props.profiles.map(get));
  return all.size === 1 ? [...all][0]! : null;
};
const picked = ref<string | null>(
  props.kind === 'group'
    ? same((p) => p.group || 'Facebook')
    : same((p) => (p.proxyId ? p.proxyId : p.proxyEnabled ? 'custom' : ''))
);
const newGroup = ref('');
const busy = ref(false);
const rows = computed(() =>
  props.kind === 'group'
    ? store.groups.map((g) => ({ id: g, name: g, sub: '', bad: false }))
    : [
        { id: '', name: 'Mạng của PC', sub: 'Không qua proxy', bad: false },
        ...store.proxies.map((x) => ({
          id: x.id,
          name: x.name,
          sub: x.lastError
            ? 'Không vào được'
            : [
                x.lastCountry,
                x.lastLatencyMs ? `${x.lastLatencyMs} ms` : '',
                `${x.assignedCount} hồ sơ đang dùng`,
              ]
                .filter(Boolean)
                .join(', '),
          bad: Boolean(x.lastError),
        })),
      ]
);
async function save(): Promise<void> {
  const group = newGroup.value.trim() || picked.value || '';
  busy.value = true;
  try {
    for (const p of props.profiles) {
      await store.updateProfile(
        p.id,
        props.kind === 'group' ? { group } : { proxyId: picked.value || null, proxy: null }
      );
    }
    toast.success(props.kind === 'group' ? 'Đã đổi nhóm' : 'Đã đổi proxy');
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <PageDialog
    :title="kind === 'group' ? 'Đổi nhóm' : 'Đổi proxy'"
    :sub="`Cho ${profiles.length === 1 ? profiles[0]!.name : `${profiles.length} hồ sơ`}`"
    @close="emit('close')"
  >
    <div class="space-y-1.5" role="radiogroup">
      <button
        v-for="r in rows"
        :key="r.id"
        type="button"
        role="radio"
        :aria-checked="picked === r.id && !newGroup"
        class="side-row is-ground flex w-full items-center gap-3 px-3 py-2.5"
        :class="picked === r.id && !newGroup ? 'is-on' : ''"
        @click="
          picked = r.id;
          newGroup = '';
        "
      >
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm font-semibold">{{ r.name }}</span>
          <span
            v-if="r.sub"
            class="block truncate text-[13px]"
            :class="r.bad ? 'text-[#ff9d8f]' : 'text-(--dim)'"
            >{{ r.sub }}</span
          >
        </span>
        <Check v-if="picked === r.id && !newGroup" class="h-4.5 w-4.5 shrink-0" />
      </button>
      <input
        v-if="kind === 'group'"
        v-model="newGroup"
        type="text"
        class="field !mt-3"
        placeholder="Hoặc gõ tên nhóm mới"
        aria-label="Tên nhóm mới"
      />
      <p v-else class="pt-1.5 text-xs text-[#93a3b4]">
        Hồ sơ đang mở thì lần mở sau mới đổi proxy.
      </p>
    </div>
    <template #foot>
      <button
        type="button"
        class="pbtn is-main w-full"
        :disabled="
          busy ||
          (kind === 'group' ? !newGroup.trim() && !picked : picked === null || picked === 'custom')
        "
        @click="save"
      >
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        Lưu
      </button>
    </template>
  </PageDialog>
</template>
