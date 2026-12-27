<script setup lang="ts">
import { computed } from 'vue';
import { Layers } from 'lucide-vue-next';
import PageRail from '@/components/page/PageRail.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useAiReplyStore } from '@/stores/aiReply';
import { useConfirmStore } from '@/stores/confirm';
import {
  AI_GROUP_LABEL,
  AI_PLATFORM_LABEL,
  aiGroupOf,
  type AiGroup,
  type AiPlatform,
} from '@/utils/aiApi';
import { AI_MODE_LABEL, useAiMode } from '@/utils/aiMode';
import type { PickRow } from '@/utils/nickPicker';
import { nickPicture } from '@/utils/nickPicture';

/** Cột nick của trang AI: nút gạt bật tắt AI, số câu đang chờ duyệt. */
const props = defineProps<{ group: AiGroup }>();
/** Mã nick đang xem, rỗng = mọi nick */
const picked = defineModel<string>({ required: true });

const ALL = 'all';
const ai = useAiReplyStore();
const accounts = useAccountsStore();
const confirm = useConfirmStore();
const { saving, setMode } = useAiMode();

const nicks = computed(() => {
  const list = ai.state.accounts.filter((a) => aiGroupOf(a.platform) === props.group);
  if (props.group === 'telegram') {
    const order = accounts.orderedAccounts.map((a) => a.id);
    return list.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }
  const order = Object.keys(AI_PLATFORM_LABEL) as AiPlatform[];
  return list.sort((a, b) => order.indexOf(a.platform) - order.indexOf(b.platform));
});
const waiting = computed(() => {
  const map: Record<string, number> = {};
  for (const d of ai.state.drafts) {
    const key = `${d.platform}:${d.account}`;
    map[key] = (map[key] || 0) + 1;
  }
  return map;
});
const running = computed(() => nicks.value.filter((a) => a.mode !== 'off'));
const rows = computed<PickRow[]>(() => {
  const mixed = new Set(nicks.value.map((a) => a.platform)).size > 1;
  return nicks.value.map((a) => ({
    id: a.key,
    name: a.name,
    section: mixed ? AI_PLATFORM_LABEL[a.platform] : undefined,
    live: a.ready,
    off: !a.ready,
    sub: !a.ready
      ? 'Mất kết nối'
      : waiting.value[a.key]
        ? `${waiting.value[a.key]} câu chờ duyệt`
        : AI_MODE_LABEL[a.mode],
    count: 0,
    acc: a.platform === 'telegram' ? accounts.getAccountById(a.id) : undefined,
    src: a.platform === 'telegram' ? undefined : nickPicture(a.platform, a.id),
  }));
});
const top = computed(() => ({
  id: ALL,
  name: 'Tất cả nick',
  short: 'Nick',
  sub: `${running.value.length} nick bật AI`,
  icon: Layers,
}));

async function flip(id: string): Promise<void> {
  if (id !== ALL) {
    const a = nicks.value.find((x) => x.key === id);
    if (a) await setMode([a], a.mode === 'off' ? 'draft' : 'off');
    return;
  }
  const off = running.value.length > 0;
  const list = off ? running.value : nicks.value;
  const ok = await confirm.ask({
    title: off ? `Tắt AI ở ${list.length} nick?` : `Bật AI cho cả ${list.length} nick?`,
    message: off
      ? 'AI ngừng đọc tin và ngừng soạn câu trả lời.'
      : 'AI soạn sẵn câu trả lời, bạn duyệt rồi mới gửi.',
    confirmText: off ? 'Tắt AI' : 'Bật AI',
    variant: off ? 'warning' : 'primary',
  });
  if (ok) await setMode(list, off ? 'off' : 'draft');
}
</script>

<template>
  <PageRail
    :model-value="picked || ALL"
    :title="group === 'facebook' ? 'Nick và Trang' : `Nick ${AI_GROUP_LABEL[group]}`"
    :add-to="
      group === 'telegram' ? '/accounts' : group === 'facebook' ? '/facebook/personal' : `/${group}`
    "
    :rows="rows"
    :top="top"
    :sortable="group === 'telegram'"
    @update:model-value="picked = $event === ALL ? '' : $event"
  >
    <template #end="{ id }">
      <SwitchToggle
        :model-value="id === ALL ? running.length > 0 : running.some((a) => a.key === id)"
        :label="`AI: ${rows.find((r) => r.id === id)?.name || 'tất cả nick'}`"
        :disabled="saving || !nicks.length"
        @update:model-value="flip(id)"
      />
    </template>
  </PageRail>
</template>
