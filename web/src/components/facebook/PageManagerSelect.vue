<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2, SearchCheck } from 'lucide-vue-next';
import AccountSelect from '@/components/facebook/AccountSelect.vue';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import type { AccountOption } from '@/utils/facebookRail';

/** Chọn nick quản lý một Trang, mỗi nick có nhãn cho biết có quản lý Trang đó không. */
const props = defineProps<{ pageId: string; pageName: string; disabled?: boolean }>();
const model = defineModel<string>({ required: true });

const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const toast = useToastStore();

const roleOf = (id: string): boolean | undefined => personal.managesPage(id, props.pageId);
const options = computed<AccountOption[]>(() => {
  const rank = (o: AccountOption): number =>
    ({ good: 0, muted: 1, bad: 2 })[o.tag?.tone || 'muted'];
  return personal.accounts
    .filter((a) => a.hasCookie)
    .map((a): AccountOption => {
      const role = roleOf(a.id);
      return {
        value: a.id,
        kind: 'nick',
        id: a.id,
        name: messenger.nickName(a.id),
        tag:
          role === undefined
            ? { text: 'Chưa kiểm tra', tone: 'muted' }
            : role
              ? { text: 'Quản lý Trang', tone: 'good' }
              : { text: 'Không quản lý', tone: 'bad' },
      };
    })
    .sort((a, b) => rank(a) - rank(b));
});
const allKnown = computed(() => options.value.every((o) => roleOf(o.value) !== undefined));
const noneManages = computed(
  () => allKnown.value && options.value.every((o) => roleOf(o.value) === false)
);
const checking = computed(() => personal.roleCheck?.pageId === props.pageId);

/** Nick chưa kiểm tra được và lý do */
const failed = ref<Array<{ id: string; error: string }>>([]);
async function check(): Promise<void> {
  failed.value = [];
  try {
    failed.value = await personal.checkPageRoles(props.pageId);
    // Đang chọn nhầm hoặc chưa chọn thì đổi sang nick quản lý thật
    const manager = options.value.find((o) => roleOf(o.value));
    if (manager && !roleOf(model.value)) model.value = manager.value;
  } catch (err) {
    toast.error(
      err instanceof WorkerOutdatedError
        ? 'Điện thoại chưa có phần kiểm tra này, hãy cài gói cập nhật mới.'
        : (err as Error).message
    );
  }
}
</script>

<template>
  <div>
    <AccountSelect
      v-model="model"
      :label="`Nick quản lý ${pageName}`"
      placeholder="Chọn nick"
      :options="options"
      :disabled="disabled || checking"
    />
    <p v-if="noneManages" class="mt-1.5 text-xs text-rose-300">
      Không nick nào ở đây quản lý Trang này. Thêm nick quản lý ở mục Nick cá nhân.
    </p>
    <p v-else-if="model && roleOf(model) === false" class="mt-1.5 text-xs text-rose-300">
      Nick này không quản lý Trang, hãy chọn nick khác.
    </p>
    <button
      type="button"
      :disabled="disabled || Boolean(personal.roleCheck)"
      class="-ml-2 inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-sky-400 hover:bg-slate-800 disabled:cursor-default disabled:opacity-60"
      @click="check"
    >
      <Loader2 v-if="checking" class="h-4 w-4 animate-spin" />
      <SearchCheck v-else class="h-4 w-4" />
      <template v-if="checking"
        >Đang kiểm tra {{ personal.roleCheck?.done }}/{{ personal.roleCheck?.total }} nick</template
      >
      <template v-else>{{ allKnown ? 'Kiểm tra lại' : 'Kiểm tra nick nào quản lý' }}</template>
    </button>
    <p v-for="f in failed" :key="f.id" class="text-xs break-words text-amber-300">
      {{ messenger.nickName(f.id) }}: {{ f.error }}
    </p>
  </div>
</template>
