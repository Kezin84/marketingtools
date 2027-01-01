<script setup lang="ts">
import { ref } from 'vue';
import { KeyRound, Loader2, Trash2 } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcFlowStore } from '@/stores/pcFlow';
import { useToastStore } from '@/stores/toast';
import { pcFlowApi } from '@/utils/pcFlowApi';

/** Ô mật khẩu: cất trên máy tính, kịch bản gõ được nhưng không ai xem lại được. */
const emit = defineEmits<{ close: []; saved: [name: string] }>();
const flow = usePcFlowStore();
const browser = usePcBrowserStore();
const toast = useToastStore();
const confirmModal = useConfirmStore();
const name = ref('');
const value = ref('');
const site = ref('');
const busy = ref(false);

async function save(): Promise<void> {
  const key = name.value.trim();
  if (!key || !value.value || busy.value) return;
  busy.value = true;
  try {
    const res = await pcFlowApi.saveSecret(browser.conn, {
      name: key,
      value: value.value,
      site: site.value.trim(),
    });
    flow.patch({ secrets: res.secrets });
    name.value = value.value = site.value = '';
    toast.success('Đã cất mật khẩu trên máy tính');
    emit('saved', key);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
async function remove(key: string): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xoá mật khẩu "${key}"?`,
    message: 'Kịch bản nào đang dùng nó sẽ dừng lại ở bước gõ mật khẩu.',
    confirmText: 'Xoá mật khẩu',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    flow.patch({ secrets: (await pcFlowApi.removeSecret(browser.conn, key)).secrets });
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <PageDialog
    title="Ô mật khẩu"
    sub="Khoá trên máy tính của bạn, cất rồi không xem lại được"
    @close="emit('close')"
  >
    <ul v-if="flow.secrets.length" class="mb-5 space-y-1.5">
      <li
        v-for="s in flow.secrets"
        :key="s.name"
        class="flex items-center gap-3 rounded-xl bg-[#0e1621] py-2 pr-1.5 pl-3"
      >
        <KeyRound class="h-4.5 w-4.5 shrink-0 text-(--chat-tick)" />
        <span class="min-w-0 flex-1">
          <span class="block truncate font-semibold text-white">{{ s.name }}</span>
          <span class="block truncate text-[13px] text-[#93a3b4]">{{
            s.site ? `Chỉ gõ ở ${s.site}` : 'Gõ được ở mọi trang'
          }}</span>
        </span>
        <button
          type="button"
          class="icon-btn"
          :aria-label="`Xoá mật khẩu ${s.name}`"
          @click="remove(s.name)"
        >
          <Trash2 class="h-4.5 w-4.5" />
        </button>
      </li>
    </ul>
    <form class="space-y-4" autocomplete="off" @submit.prevent="save">
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Tên để nhớ</span>
        <input
          v-model="name"
          type="text"
          class="field"
          maxlength="60"
          placeholder="Ví dụ: Trang nhà cung cấp"
        />
      </label>
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Mật khẩu</span>
        <input v-model="value" type="password" class="field" autocomplete="new-password" />
      </label>
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Chỉ cho gõ ở trang</span>
        <input v-model="site" type="text" class="field" placeholder="Ví dụ: nhacungcap.vn" />
        <span class="mt-1.5 block text-[13px] text-[#93a3b4]"
          >Nên ghi, để lỡ mở nhầm trang khác thì máy không gõ mật khẩu vào đó.</span
        >
      </label>
      <button
        type="submit"
        class="pbtn is-main w-full !min-h-11"
        :disabled="busy || !name.trim() || !value"
      >
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        Cất mật khẩu
      </button>
    </form>
  </PageDialog>
</template>
