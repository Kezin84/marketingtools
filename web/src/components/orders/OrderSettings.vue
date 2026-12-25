<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Loader2, Plus, Trash2 } from 'lucide-vue-next';
import { useAccountsStore } from '@/stores/accounts';
import { useInboxStore } from '@/stores/inbox';
import { useOrdersStore, type OrderConfig } from '@/stores/orders';
import { useToastStore } from '@/stores/toast';

const store = useOrdersStore();
const accounts = useAccountsStore();
const inbox = useInboxStore();
const toast = useToastStore();

const copy = (c: OrderConfig | null) => (c ? (JSON.parse(JSON.stringify(c)) as OrderConfig) : null);
const draft = ref(copy(store.config));
const saved = ref(JSON.stringify(store.config));
const dirty = computed(() => JSON.stringify(draft.value) !== saved.value);
watch(
  () => store.config,
  (c) => {
    if (draft.value && dirty.value) return;
    draft.value = copy(c);
    saved.value = JSON.stringify(c);
  }
);
const saving = ref(false);

const TEXTS = [
  { key: 'askQuantity', label: 'Câu đầu tiên, hỏi số lượng' },
  { key: 'askAddress', label: 'Hỏi địa chỉ' },
  { key: 'askPhone', label: 'Hỏi số điện thoại' },
  { key: 'done', label: 'Khi đã đủ thông tin' },
] as const;

function addSupplier(): void {
  draft.value?.suppliers.push({
    id: crypto.randomUUID(),
    name: '',
    link: '',
    template: 'Còn {item} không ạ? Mình cần {quantity}.',
  });
}

/** Nick đã bật bot đơn nhưng phần Tự động trả lời đang tắt thì bot vẫn im */
const sleeping = computed(() => {
  const s = inbox.autoReplySettings;
  if (!draft.value?.bot.enabled) return [];
  return accounts.orderedAccounts.filter((a) => {
    if (!draft.value?.bot.accountIds.includes(a.id)) return false;
    return !(s.byAccount[a.id] || s.defaultRule).enabled;
  });
});

async function save(): Promise<void> {
  if (!draft.value || saving.value) return;
  if (draft.value.suppliers.some((s) => !s.name.trim())) {
    toast.error('Có nhà cung cấp chưa điền tên');
    return;
  }
  saving.value = true;
  try {
    await store.saveConfig(draft.value);
    draft.value = copy(store.config);
    saved.value = JSON.stringify(store.config);
    toast.success('Đã lưu cài đặt đơn');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}

const input =
  'w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 outline-none focus:border-sky-500 lg:text-sm';
const card = 'space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4';
</script>

<template>
  <form v-if="draft" class="mx-auto max-w-2xl space-y-3" @submit.prevent="save">
    <section :class="card">
      <h2 class="font-semibold text-white">Nhà cung cấp</h2>
      <p class="text-xs text-slate-400">
        Link chat dạng m.me/tên-nick. Trong câu hỏi, {item} là món, {quantity} là số lượng.
      </p>
      <div v-for="(s, i) in draft.suppliers" :key="s.id" class="space-y-2 rounded-xl bg-slate-950/60 p-3">
        <div class="flex gap-2">
          <input v-model="s.name" type="text" placeholder="Tên NCC" aria-label="Tên nhà cung cấp" :class="input" />
          <button type="button" class="shrink-0 rounded-xl px-3 text-rose-300 hover:bg-slate-800" :aria-label="`Bỏ ${s.name || 'nhà cung cấp'}`" @click="draft.suppliers.splice(i, 1)">
            <Trash2 class="h-4 w-4" />
          </button>
        </div>
        <input v-model="s.link" type="text" inputmode="url" placeholder="m.me/ten-nick" aria-label="Link chat" :class="input" />
        <input v-model="s.template" type="text" aria-label="Câu hỏi mẫu" :class="input" />
      </div>
      <button type="button" class="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 px-3.5 py-2.5 text-xs font-semibold hover:bg-slate-800" @click="addSupplier">
        <Plus class="h-4 w-4" />Thêm nhà cung cấp
      </button>
    </section>

    <section :class="card">
      <label class="flex items-center justify-between gap-3">
        <span>
          <span class="block font-semibold text-white">Bot hỏi thông tin đơn</span>
          <span class="block text-xs text-slate-400">Khách hỏi còn hàng không thì bot xin số lượng, địa chỉ, SĐT. Bot không báo giá hay hứa còn hàng.</span>
        </span>
        <input v-model="draft.bot.enabled" type="checkbox" class="h-5 w-5 shrink-0 accent-sky-500" />
      </label>
      <template v-if="draft.bot.enabled">
        <fieldset class="space-y-1.5">
          <legend class="text-xs text-slate-400">Nick được dùng bot, nên thử một nick trước</legend>
          <div class="flex flex-wrap gap-2 pt-1">
            <label v-for="a in accounts.orderedAccounts" :key="a.id" class="flex min-h-10 cursor-pointer items-center gap-2 rounded-xl bg-slate-950/60 px-3 text-xs">
              <input v-model="draft.bot.accountIds" type="checkbox" :value="a.id" class="h-4 w-4 accent-sky-500" />{{ a.nick }}
            </label>
          </div>
        </fieldset>
        <p v-if="sleeping.length" class="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {{ sleeping.map((a) => a.nick).join(', ') }} đang tắt Tự động trả lời nên bot chưa chạy.
          <RouterLink to="/auto-reply" class="font-semibold underline">Mở để bật</RouterLink>
        </p>
        <label v-for="t in TEXTS" :key="t.key" class="block space-y-1 text-xs text-slate-400">
          {{ t.label }}
          <textarea data-spin="one" v-model="draft.bot[t.key]" rows="2" :class="input" />
        </label>
        <p class="text-xs text-slate-400">{name} là tên khách.</p>
      </template>
    </section>

    <section :class="card">
      <label class="flex items-center justify-between gap-3">
        <span class="font-semibold text-white">Nhắc tôi khi NCC chưa trả lời sau (phút)</span>
        <input v-model.number="draft.remindMinutes" type="number" min="1" max="240" :class="[input, '!w-20 text-center']" />
      </label>
      <label class="flex items-center justify-between gap-3">
        <span>
          <span class="block text-slate-200">Đồng thời xin khách chờ thêm</span>
          <span class="block text-xs text-slate-400">Gửi một lần mỗi lượt hỏi, chỉ ở nick đang bật bot.</span>
        </span>
        <input v-model="draft.waitEnabled" type="checkbox" class="h-5 w-5 shrink-0 accent-sky-500" />
      </label>
      <textarea data-spin="one" v-if="draft.waitEnabled" v-model="draft.waitText" rows="2" aria-label="Tin xin khách chờ" :class="input" />
    </section>

    <button type="submit" :disabled="saving || !dirty" class="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 py-3 font-semibold text-white hover:bg-sky-400 disabled:opacity-50">
      <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />{{ dirty ? 'Lưu cài đặt' : 'Đã lưu' }}
    </button>
  </form>
</template>
