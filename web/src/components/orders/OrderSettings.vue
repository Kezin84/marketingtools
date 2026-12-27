<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Loader2, Plus, Trash2 } from 'lucide-vue-next';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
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
    toast.error('Có nguồn hàng chưa điền tên');
    return;
  }
  saving.value = true;
  try {
    await store.saveConfig(draft.value);
    draft.value = copy(store.config);
    saved.value = JSON.stringify(store.config);
    toast.success('Đã lưu');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}

function flipNick(id: string): void {
  const bot = draft.value?.bot;
  if (!bot) return;
  bot.accountIds = bot.accountIds.includes(id)
    ? bot.accountIds.filter((x) => x !== id)
    : [...bot.accountIds, id];
}
</script>

<template>
  <form v-if="draft" class="flex min-h-0 flex-1 flex-col" @submit.prevent="save">
    <div class="min-h-0 flex-1 overflow-y-auto bg-[#0e1621] p-4 text-sm text-slate-200 lg:p-5">
      <div class="mx-auto max-w-[760px] space-y-3.5">
        <section class="pcard space-y-3">
          <div>
            <h3 class="font-semibold text-white">Nguồn hàng</h3>
            <p class="text-[13px] text-[#93a3b4]">
              Chỗ anh hỏi còn hàng không. Trong câu hỏi, {item} là món, {quantity} là số lượng.
            </p>
          </div>
          <div
            v-for="(s, i) in draft.suppliers"
            :key="s.id"
            class="grid gap-2 rounded-xl bg-white/4 p-3 sm:grid-cols-2"
          >
            <input
              v-model="s.name"
              type="text"
              placeholder="Tên nguồn hàng"
              aria-label="Tên nguồn hàng"
              class="field"
            />
            <div class="flex gap-2">
              <input
                v-model="s.link"
                type="text"
                inputmode="url"
                placeholder="Link chat: m.me/ten-nick"
                aria-label="Link chat"
                class="field"
              />
              <button
                type="button"
                class="icon-btn hover:!text-[#ffb4a8]"
                :title="`Bỏ ${s.name || 'nguồn hàng này'}`"
                :aria-label="`Bỏ ${s.name || 'nguồn hàng này'}`"
                @click="draft.suppliers.splice(i, 1)"
              >
                <Trash2 class="h-4.5 w-4.5" />
              </button>
            </div>
            <input
              v-model="s.template"
              type="text"
              aria-label="Câu hỏi mẫu"
              class="field sm:col-span-2"
            />
          </div>
          <button type="button" class="pbtn" @click="addSupplier">
            <Plus class="h-4 w-4" /> Thêm nguồn hàng
          </button>
        </section>

        <section class="pcard space-y-3.5">
          <div class="flex items-center justify-between gap-3">
            <div>
              <h3 class="font-semibold text-white">Bot hỏi thông tin đơn</h3>
              <p class="text-[13px] text-[#93a3b4]">
                Khách hỏi còn hàng không thì bot xin số lượng, địa chỉ, số điện thoại. Bot không báo
                giá hay hứa còn hàng.
              </p>
            </div>
            <SwitchToggle v-model="draft.bot.enabled" label="Bot hỏi thông tin đơn" />
          </div>
          <template v-if="draft.bot.enabled">
            <div>
              <p class="text-[13px] text-[#93a3b4]">Nick được dùng bot, nên thử một nick trước</p>
              <div class="mt-2 flex flex-wrap gap-2">
                <button
                  v-for="a in accounts.orderedAccounts"
                  :key="a.id"
                  type="button"
                  class="chip"
                  :class="draft.bot.accountIds.includes(a.id) ? 'is-on' : ''"
                  :aria-pressed="draft.bot.accountIds.includes(a.id)"
                  @click="flipNick(a.id)"
                >
                  {{ a.nick }}
                </button>
              </div>
            </div>
            <p
              v-if="sleeping.length"
              class="rounded-xl bg-[#8a5d10]/30 px-3 py-2.5 text-[13px] text-[#ffd685]"
            >
              {{ sleeping.map((a) => a.nick).join(', ') }} đang tắt phần Trả lời theo mẫu nên bot
              chưa chạy.
              <RouterLink to="/auto-reply" class="font-semibold underline">Mở để bật</RouterLink>
            </p>
            <label v-for="t in TEXTS" :key="t.key" class="block text-[13px] text-[#93a3b4]">
              {{ t.label }}
              <textarea v-model="draft.bot[t.key]" data-spin="one" rows="2" class="field mt-1.5" />
            </label>
            <p class="text-[13px] text-[#93a3b4]">{name} là tên khách.</p>
          </template>
        </section>

        <section class="pcard space-y-3.5">
          <label class="flex items-center justify-between gap-3">
            <span class="font-semibold text-white">Nhắc anh khi nguồn chưa trả lời sau (phút)</span>
            <input
              v-model.number="draft.remindMinutes"
              type="number"
              min="1"
              max="240"
              class="field !w-20 text-center"
            />
          </label>
          <div class="flex items-center justify-between gap-3">
            <div>
              <p class="font-semibold text-white">Lúc đó xin khách chờ thêm</p>
              <p class="text-[13px] text-[#93a3b4]">
                Gửi một lần mỗi lượt hỏi, chỉ ở nick đang bật bot.
              </p>
            </div>
            <SwitchToggle v-model="draft.waitEnabled" label="Xin khách chờ thêm" />
          </div>
          <textarea
            v-if="draft.waitEnabled"
            v-model="draft.waitText"
            data-spin="one"
            rows="2"
            aria-label="Tin xin khách chờ"
            class="field"
          />
        </section>
      </div>
    </div>
    <footer class="flex shrink-0 justify-end border-t border-black/30 bg-[#17212b] p-3">
      <button type="submit" class="pbtn is-main max-lg:w-full" :disabled="saving || !dirty">
        <Loader2 v-if="saving" class="h-4 w-4 animate-spin" /> {{ dirty ? 'Lưu' : 'Đã lưu' }}
      </button>
    </footer>
  </form>
  <p v-else class="m-auto p-6 text-sm text-[#93a3b4]">
    {{ store.loadError || 'Đang tải...' }}
  </p>
</template>
