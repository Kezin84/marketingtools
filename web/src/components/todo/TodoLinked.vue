<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Check, ClipboardList, Loader2, Trash2 } from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import TodoKindTag from '@/components/todo/TodoKindTag.vue';
import TodoWhen from '@/components/todo/TodoWhen.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useCrmStore } from '@/stores/crm';
import { useOrdersStore } from '@/stores/orders';
import { useToastStore } from '@/stores/toast';
import { useTodosStore, type TodoColumn, type TodoItem, type TodoWho } from '@/stores/todos';
import { platformTabOf } from '@/utils/crmTarget';
import { orderTitle, whenText } from '@/utils/orderCalendar';
import { orderState } from '@/utils/orderStatus';
import { sharedPath } from '@/utils/platform';
import { TODO_COLUMNS } from '@/utils/todoLook';

/** Chi tiết của hẹn nhắc khách hoặc đơn giao. Sửa ở đây là sửa luôn ở hồ sơ khách, trang Đơn hàng. */
const props = defineProps<{ item: TodoItem }>();
const emit = defineEmits<{ chat: [who: TodoWho] }>();
const store = useTodosStore();
const crm = useCrmStore();
const orders = useOrdersStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const route = useRoute();
const router = useRouter();

const column = computed({
  get: () => props.item.column as string,
  set: (id) => void store.move(props.item, id as TodoColumn),
});
const done = computed(() => props.item.column === 'done');

const at = ref(props.item.dueAt);
const note = ref(props.item.reminder?.note || '');
watch(
  () => props.item.dueAt,
  (v) => (at.value = v)
);
const changed = computed(
  () =>
    at.value !== props.item.dueAt ||
    (props.item.reminder && note.value.trim() !== props.item.reminder.note)
);
const busy = ref(false);
async function save(): Promise<void> {
  const { order, reminder } = props.item;
  busy.value = true;
  try {
    if (order) await orders.schedule(order.id, at.value);
    else if (reminder) {
      const moved = at.value !== reminder.dueAt;
      await crm.updateReminder(reminder.id, {
        ...(note.value.trim() ? { note: note.value.trim() } : {}),
        ...(moved ? { dueAt: at.value } : {}),
      });
      note.value = note.value.trim() || reminder.note;
    }
    toast.success(order ? `Sẽ giao lúc ${whenText(at.value)}` : 'Đã lưu lời hẹn');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
async function remove(): Promise<void> {
  const r = props.item.reminder;
  if (!r) return;
  const sure = await confirm.ask({
    title: 'Xoá lời hẹn này?',
    message: r.note,
    confirmText: 'Xoá lời hẹn',
    variant: 'danger',
  });
  if (!sure) return;
  try {
    await crm.deleteReminder(r.id);
    store.close();
  } catch (err) {
    toast.error((err as Error).message);
  }
}
function openOrder(id: string): void {
  store.close();
  void router.push({ path: sharedPath(route.path, 'orders'), query: { id } });
}
</script>

<template>
  <SidePanel
    :title="item.order ? 'Đơn phải giao' : 'Hẹn nhắc khách'"
    :sub="item.order ? 'Lấy từ trang Đơn hàng' : 'Lấy từ hồ sơ khách'"
    @close="store.close()"
  >
    <template #actions>
      <button
        v-if="item.reminder"
        type="button"
        class="icon-btn hover:!text-[#ffb4a8]"
        title="Xoá lời hẹn"
        aria-label="Xoá lời hẹn"
        @click="remove"
      >
        <Trash2 class="h-4.5 w-4.5" />
      </button>
    </template>

    <div class="space-y-5">
      <div class="space-y-3">
        <TodoKindTag :kind="item.kind" />
        <h3 class="text-[19px] leading-[26px] font-bold break-words text-white">
          {{ item.order ? orderTitle(item.order) : item.title }}
        </h3>
        <SegTabs v-model="column" :tabs="TODO_COLUMNS" label="Đang ở cột nào" />
      </div>

      <div v-if="item.who" class="flex items-center gap-3 rounded-2xl bg-[#0e1621] p-3">
        <span class="relative shrink-0" style="--av: 40px">
          <FacebookAvatar :name="item.whoName" size="rail" />
          <PlatformIcon
            v-if="item.platform"
            :name="platformTabOf(item.platform)"
            class="absolute -right-1 -bottom-1 h-4.5 w-4.5 rounded-full ring-2 ring-[#0e1621]"
          />
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate font-semibold text-white">{{ item.whoName }}</span>
          <span class="block truncate text-[13px] text-[#93a3b4]">Nhắn với {{ item.nick }}</span>
        </span>
        <button type="button" class="pbtn" @click="emit('chat', item.who)">Mở tin nhắn</button>
      </div>

      <dl v-if="item.order" class="space-y-2.5">
        <div class="flex items-center gap-3">
          <dt class="w-24 shrink-0 text-[13px] text-[#93a3b4]">Trạng thái</dt>
          <dd>
            <span
              class="rounded-full px-2.5 py-0.5 text-xs font-semibold"
              :class="orderState(item.order).cls"
              >{{ orderState(item.order).label }}</span
            >
          </dd>
        </div>
        <template
          v-for="[label, value] in [
            ['Điện thoại', item.order.phone],
            ['Địa chỉ', item.order.address],
            ['Giá bán', item.order.price],
            ['Ghi chú', item.order.note],
          ]"
          :key="label"
        >
          <div v-if="value" class="flex gap-3">
            <dt class="w-24 shrink-0 text-[13px] text-[#93a3b4]">{{ label }}</dt>
            <dd class="min-w-0 break-words text-white">{{ value }}</dd>
          </div>
        </template>
      </dl>

      <section v-if="!done" class="space-y-2">
        <h4 class="text-[13px] text-[#93a3b4]">{{ item.order ? 'Giờ giao' : 'Nhắc lúc' }}</h4>
        <TodoWhen v-model="at" />
      </section>
      <label v-if="item.reminder" class="block space-y-2">
        <span class="text-[13px] text-[#93a3b4]">Nội dung nhắc</span>
        <textarea v-model="note" rows="3" maxlength="400" class="field resize-y" />
      </label>
    </div>

    <template #foot>
      <div class="flex flex-wrap gap-2 [&>*]:flex-1">
        <button v-if="item.order" type="button" class="pbtn" @click="openOrder(item.order.id)">
          <ClipboardList class="h-4 w-4" /> Mở đơn
        </button>
        <button
          v-if="changed"
          type="button"
          class="pbtn is-main"
          :disabled="busy || !at"
          @click="save"
        >
          <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Lưu
        </button>
        <button
          v-else-if="!done"
          type="button"
          class="pbtn !bg-[#1f7a45] !text-white"
          :disabled="Boolean(store.moving)"
          @click="store.move(item, 'done')"
        >
          <Check class="h-4 w-4" /> {{ item.order ? 'Đã giao' : 'Đã xong' }}
        </button>
        <button
          v-else-if="item.reminder"
          type="button"
          class="pbtn"
          :disabled="Boolean(store.moving)"
          @click="store.move(item, 'todo')"
        >
          Nhắc lại việc này
        </button>
      </div>
    </template>
  </SidePanel>
</template>
