<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2, Trash2 } from 'lucide-vue-next';
import AccountSelect from '@/components/facebook/AccountSelect.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { useConfirmStore } from '@/stores/confirm';
import { normalizeGroupUrl, useGroupShareStore, type ShareGroup } from '@/stores/groupShare';
import { useGroupShareDraftStore, type ShareAcc } from '@/stores/groupShareDraft';
import { useToastStore } from '@/stores/toast';
import type { AccountOption } from '@/utils/facebookRail';

/** Thêm nhóm, hoặc chỉnh một nhóm: đăng bằng acc nào, lời dẫn riêng, tên, link, nội quy. */
const props = defineProps<{
  group?: ShareGroup;
  /** Chỉ sửa thông tin nhóm, không có phần riêng của lần share */
  plain?: boolean;
  /** Nhóm mới là của nick hoặc Trang này */
  account?: ShareAcc;
}>();
const emit = defineEmits<{ close: []; added: [id: string] }>();
const share = useGroupShareStore();
const draft = useGroupShareDraftStore();
const confirm = useConfirmStore();
const toast = useToastStore();

const owners = props.account ? [props.account] : draft.accs;
const form = ref<ShareGroup>(
  props.group
    ? { ...props.group }
    : {
        id: crypto.randomUUID(),
        name: '',
        url: '',
        rules: '',
        everyDays: 0,
        identity: owners[0]?.label || '',
        ...(owners.length ? { accountIds: owners.map((a) => a.id) } : {}),
      }
);
const saving = ref(false);

// ── Riêng lượt share này ──
const joined = computed(() => Boolean(props.group && draft.joinedBy(props.group).length));
const whoOptions = computed<AccountOption[]>(() => [
  ...(joined.value
    ? [{ value: '', kind: 'all' as const, id: '', name: 'Tự xếp theo cách đăng' }]
    : []),
  ...draft.identities,
]);
const who = computed({
  get: () => draft.who[form.value.id] || (joined.value ? '' : props.group?.identity || ''),
  set: (name: string) => (draft.who[form.value.id] = name),
});

async function save(): Promise<void> {
  const g = form.value;
  if (saving.value) return;
  const url = normalizeGroupUrl(g.url);
  if (!g.name.trim()) return toast.error('Nhóm chưa có tên');
  if (!url) return toast.error('Link phải có dạng facebook.com/groups/...');
  if (share.groups.some((x) => x.id !== g.id && x.url === url))
    return toast.error('Nhóm này có trong danh sách rồi');
  const clean: ShareGroup = {
    ...g,
    name: g.name.trim(),
    url,
    rules: g.rules.trim(),
    everyDays: Math.min(90, Math.max(0, Math.round(Number(g.everyDays) || 0))),
  };
  saving.value = true;
  try {
    await share.saveGroups(
      props.group ? share.groups.map((x) => (x.id === g.id ? clean : x)) : [...share.groups, clean]
    );
    toast.success('Đã lưu nhóm');
    if (!props.group) emit('added', g.id);
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}
async function remove(): Promise<void> {
  const { id, name } = form.value;
  const ok = await confirm.ask({
    title: `Bỏ ${name} khỏi danh sách?`,
    message: 'Chỉ xoá trong SUPER SONAI, không ảnh hưởng nhóm trên Facebook.',
    confirmText: 'Bỏ nhóm',
    cancelText: 'Giữ lại',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await share.saveGroups(share.groups.filter((x) => x.id !== id));
    draft.picked = draft.picked.filter((x) => x !== id);
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <SidePanel :title="group?.name || 'Thêm nhóm'" @close="emit('close')">
    <section v-if="group && !plain" class="mb-5 space-y-3 border-b border-black/25 pb-5">
      <h4 class="font-bold text-white">Riêng lần share này</h4>
      <div>
        <p class="mb-1.5 text-[13px] text-[#93a3b4]">Đăng bằng</p>
        <AccountSelect
          v-model="who"
          :label="`Đăng vào ${group.name} bằng`"
          :options="whoOptions"
          placeholder="Chọn nick hoặc Trang"
        />
      </div>
      <label class="block">
        <span class="mb-1.5 block text-[13px] text-[#93a3b4]">Lời dẫn riêng</span>
        <textarea
          v-model="draft.custom[group.id]"
          data-spin="many"
          rows="3"
          placeholder="Bỏ trống thì dùng lời dẫn chung"
          class="field resize-y"
        />
      </label>
    </section>
    <form id="group-form" class="space-y-3" @submit.prevent="save">
      <h4 v-if="group && !plain" class="font-bold text-white">Thông tin nhóm</h4>
      <label class="block">
        <span class="mb-1.5 block text-[13px] text-[#93a3b4]">Tên nhóm</span>
        <input v-model="form.name" type="text" class="field" />
      </label>
      <label class="block">
        <span class="mb-1.5 block text-[13px] text-[#93a3b4]">Link nhóm</span>
        <input
          v-model="form.url"
          type="text"
          inputmode="url"
          placeholder="facebook.com/groups/"
          class="field"
        />
      </label>
      <label class="block">
        <span class="mb-1.5 block text-[13px] text-[#93a3b4]">Hay đăng bằng acc nào</span>
        <input
          v-model="form.identity"
          type="text"
          list="share-identities"
          placeholder="Tên nick hoặc Trang"
          class="field"
        />
        <datalist id="share-identities">
          <option v-for="i in draft.identities" :key="i.value" :value="i.value" />
        </datalist>
      </label>
      <label class="block">
        <span class="mb-1.5 block text-[13px] text-[#93a3b4]"
          >Mấy ngày mới đăng lại một lần (0 là lúc nào cũng được)</span
        >
        <input v-model.number="form.everyDays" type="number" min="0" max="90" class="field !w-28" />
      </label>
      <label class="block">
        <span class="mb-1.5 block text-[13px] text-[#93a3b4]">Nội quy cần nhớ</span>
        <textarea v-model="form.rules" rows="3" class="field resize-y" />
      </label>
    </form>
    <template #foot>
      <div class="flex gap-2">
        <button v-if="group" type="button" class="pbtn is-bad" @click="remove">
          <Trash2 class="h-4 w-4" /> Bỏ nhóm
        </button>
        <button type="submit" form="group-form" class="pbtn is-main flex-1" :disabled="saving">
          <Loader2 v-if="saving" class="h-4 w-4 animate-spin" /> Lưu nhóm
        </button>
      </div>
    </template>
  </SidePanel>
</template>
