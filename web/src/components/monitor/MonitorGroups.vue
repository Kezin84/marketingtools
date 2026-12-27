<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Check, RefreshCw } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import KeywordBox from '@/components/monitor/KeywordBox.vue';
import ListRow from '@/components/page/ListRow.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useToastStore } from '@/stores/toast';
import type { DialogDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { foldText } from '@/utils/listChips';
import type { MonitorDraft } from '@/utils/monitorDraft';

/** Phần riêng của một nick: từ khoá riêng, quét nhóm nào */
const props = defineProps<{ id: string; name: string; form: MonitorDraft }>();
const accounts = useAccountsStore();
const toast = useToastStore();
const search = ref('');
const show = ref<'all' | 'main' | 'archived' | 'selected'>('all');
const syncing = ref(false);

watch(
  () => props.id,
  (id) => {
    accounts.watchDialogs(id);
    search.value = '';
  },
  { immediate: true }
);

const rule = computed(() => props.form.rule(props.id));
const scope = computed({
  get: () => rule.value.scopeMode as string,
  set: (v) =>
    props.form.setRule(props.id, {
      scopeMode: v === 'all_groups' ? 'all_groups' : 'selected_groups',
    }),
});
const groups = computed<DialogDoc[]>(() =>
  (accounts.dialogsByAccount[props.id] || []).filter((d) => d.type !== 'private')
);
const picked = computed(() => new Set(rule.value.selectedChatIds));
/** Nhóm đã chọn lên đầu, tính theo lúc mở để bấm chọn thì dòng không nhảy chỗ */
const first = ref(new Set<string>());
watch(
  () => [props.id, show.value, groups.value.length],
  () => (first.value = new Set(picked.value)),
  { immediate: true }
);
const shown = computed(() => {
  const q = foldText(search.value.trim());
  return groups.value
    .filter(
      (d) =>
        (show.value !== 'main' || !d.archived) &&
        (show.value !== 'archived' || d.archived) &&
        (show.value !== 'selected' || picked.value.has(d.id)) &&
        (!q || foldText(`${d.title} ${d.username || ''} ${d.id}`).includes(q))
    )
    .sort(
      (a, b) =>
        Number(first.value.has(b.id)) - Number(first.value.has(a.id)) ||
        a.title.localeCompare(b.title)
    );
});
const TABS = computed(
  () =>
    [
      ['all', 'Tất cả'],
      ['main', 'Đang dùng'],
      ['archived', 'Lưu trữ'],
      ['selected', `Đã chọn ${picked.value.size}`],
    ] as const
);

function flip(id: string): void {
  const ids = rule.value.selectedChatIds;
  props.form.setGroups(props.id, picked.value.has(id) ? ids.filter((x) => x !== id) : [...ids, id]);
}
function pickAll(): void {
  props.form.setGroups(props.id, [
    ...new Set([...rule.value.selectedChatIds, ...shown.value.map((d) => d.id)]),
  ]);
}
async function sync(): Promise<void> {
  syncing.value = true;
  try {
    await dispatchWorkerCommand('sync_dialogs', {}, props.id, 60_000);
    toast.success('Đã lấy lại danh sách nhóm.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    syncing.value = false;
  }
}
</script>

<template>
  <div class="space-y-5">
    <ul class="space-y-3">
      <li class="flex items-center justify-between gap-3">
        <b class="text-white">Quét bằng {{ name }}</b>
        <SwitchToggle
          :model-value="rule.enabled"
          :label="`Quét bằng ${name}`"
          @update:model-value="form.setRule(id, { enabled: $event })"
        />
      </li>
      <li class="flex items-center justify-between gap-3">
        <span>Dùng thêm từ khoá chung</span>
        <SwitchToggle
          small
          :model-value="rule.useGlobalKeywords"
          label="Dùng thêm từ khoá chung"
          @update:model-value="form.setRule(id, { useGlobalKeywords: $event })"
        />
      </li>
      <li class="flex items-center justify-between gap-3">
        <span>Bỏ qua nhóm trong Lưu trữ</span>
        <SwitchToggle
          small
          :model-value="rule.skipArchived"
          label="Bỏ qua nhóm trong Lưu trữ"
          @update:model-value="form.setRule(id, { skipArchived: $event })"
        />
      </li>
      <li class="flex items-center justify-between gap-3">
        <span>Bỏ qua bot và tin của các nick mình</span>
        <SwitchToggle
          small
          :model-value="rule.skipOwnMessages && rule.skipBots"
          label="Bỏ qua bot và tin của các nick mình"
          @update:model-value="form.setRule(id, { skipOwnMessages: $event, skipBots: $event })"
        />
      </li>
    </ul>

    <KeywordBox
      :model-value="rule.keywords"
      title="Từ khoá riêng của nick này"
      placeholder="Thêm từ khoá"
      @update:model-value="form.setRule(id, { keywords: $event })"
    />
    <KeywordBox
      :model-value="rule.excludeKeywords || []"
      title="Bỏ qua tin có từ này"
      placeholder="Thêm từ cần bỏ qua"
      minus
      @update:model-value="form.setRule(id, { excludeKeywords: $event })"
    />

    <section class="space-y-2.5">
      <h4 class="text-sm font-semibold text-white">Quét trong nhóm nào</h4>
      <SegTabs
        v-model="scope"
        label="Quét trong nhóm nào"
        :tabs="[
          { id: 'all_groups', label: 'Tất cả nhóm' },
          { id: 'selected_groups', label: 'Nhóm đã chọn', count: picked.size },
        ]"
      />
      <template v-if="scope === 'selected_groups'">
        <div class="flex gap-2">
          <input
            v-model="search"
            type="search"
            class="field"
            placeholder="Tìm nhóm"
            aria-label="Tìm nhóm"
          />
          <button
            type="button"
            class="pbtn !px-3"
            title="Lấy lại danh sách nhóm"
            aria-label="Lấy lại danh sách nhóm"
            :disabled="syncing"
            @click="sync"
          >
            <RefreshCw class="h-4 w-4" :class="syncing ? 'animate-spin' : ''" />
          </button>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="[key, label] in TABS"
            :key="key"
            type="button"
            class="chip"
            :class="show === key ? 'is-on' : ''"
            @click="show = key"
          >
            {{ label }}
          </button>
        </div>
        <div v-if="shown.length" class="flex gap-4 text-[13px] font-semibold text-(--chat-tick)">
          <button type="button" class="cursor-pointer hover:underline" @click="pickAll">
            Chọn cả {{ shown.length }} nhóm
          </button>
          <button
            v-if="picked.size"
            type="button"
            class="cursor-pointer hover:underline"
            @click="form.setGroups(id, [])"
          >
            Bỏ chọn hết
          </button>
        </div>
        <div class="-mx-2 space-y-0.5">
          <ListRow
            v-for="d in shown"
            :key="d.id"
            :title="d.title"
            :sub="
              [d.username && `@${d.username}`, d.archived && 'Lưu trữ']
                .filter(Boolean)
                .join(' · ') || (d.type === 'channel' ? 'Kênh' : 'Nhóm')
            "
            @click="flip(d.id)"
          >
            <template #lead>
              <TelegramAvatar
                :account-id="id"
                :entity-id="d.id"
                :has-photo="d.hasPhoto !== false"
                :name="d.title"
                fallback-color="#334155"
                size="sm"
              />
            </template>
            <template #end>
              <span
                class="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full"
                :class="picked.has(d.id) ? 'bg-(--chat-main) text-white' : 'ring-2 ring-[#42525f]'"
              >
                <Check v-if="picked.has(d.id)" class="h-3.5 w-3.5" stroke-width="3" />
              </span>
            </template>
          </ListRow>
          <p v-if="!shown.length" class="px-2 py-6 text-center text-[13px] text-slate-400">
            {{
              groups.length
                ? 'Không có nhóm nào khớp.'
                : 'Chưa có danh sách nhóm. Bấm nút xoay ở trên để tải.'
            }}
          </p>
        </div>
      </template>
    </section>
  </div>
</template>
