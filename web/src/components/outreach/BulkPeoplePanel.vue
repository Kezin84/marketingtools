<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Check, Search } from 'lucide-vue-next';
import BulkFace from '@/components/outreach/BulkFace.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { useCrmStore } from '@/stores/crm';
import type { BulkNick, BulkTarget } from '@/utils/bulkForm';
import type { BulkPeople } from '@/utils/bulkPeople';
import type { CrmPlatform } from '@/utils/crmTarget';
import { foldText } from '@/utils/listChips';
import { shortDay } from '@/utils/time';

/** Danh sách người nhận: bấm vào từng dòng để thêm hoặc bỏ. */
const props = defineProps<{
  platform: CrmPlatform;
  people: BulkPeople;
  nicks: BulkNick[];
  /** Nhiều nick thì ghi thêm nick nào nhắn */
  many: boolean;
}>();
const emit = defineEmits<{ close: [] }>();

const PAGE = 100;
const crm = useCrmStore();
const { all, isPicked, dropOf, result } = props.people;
const tab = ref(result.value.people.length ? 'on' : 'all');
const search = ref('');
const limit = ref(PAGE);
watch([tab, search], () => (limit.value = PAGE));

const picked = computed(() => all.value.filter((t) => isPicked.value(t)));
/** Bỏ chọn xong dòng đó vẫn nằm yên, để bấm lại được */
const kept = ref(new Set<string>());
watch(tab, () => (kept.value = new Set()));
const shown = computed(() => {
  const q = foldText(search.value.trim());
  const list =
    tab.value === 'on'
      ? all.value.filter((t) => isPicked.value(t) || kept.value.has(t.key))
      : all.value;
  return q ? list.filter((t) => foldText(`${t.name} ${t.username} ${t.to}`).includes(q)) : list;
});
const everyOn = computed(
  () => shown.value.length > 0 && shown.value.every((t) => isPicked.value(t))
);
function set(list: BulkTarget[], on: boolean): void {
  if (!on) kept.value = new Set([...kept.value, ...list.map((t) => t.key)]);
  props.people.setMany(list, on);
}

const nickName = computed(() => new Map(props.nicks.map((n) => [n.id, n.name])));
const subOf = (t: BulkTarget): string => {
  const typed = !/^(u|person:|chat:|!)/.test(t.to) && !(t.chatId && t.to === t.chatId) && t.to;
  return [
    t.username ? `@${t.username}` : props.platform !== 'page' && !t.at && !t.crmId && typed,
    props.many && nickName.value.get(t.account),
    t.at && `nhắn ${shortDay(t.at)}`,
  ]
    .filter(Boolean)
    .join(', ');
};
const tagsOf = (t: BulkTarget) => t.tags.flatMap((id) => crm.tagMap[id] || []).slice(0, 2);
const WHY = { sent: 'Đã nhắn ở đợt trước', bad: 'Khách bom hàng' };
</script>

<template>
  <SidePanel
    title="Người nhận"
    :sub="`${result.people.length} người sẽ nhận`"
    @close="emit('close')"
  >
    <div class="space-y-3">
      <SegTabs
        v-model="tab"
        label="Lọc danh sách"
        :tabs="[
          { id: 'on', label: 'Đang chọn', count: picked.length },
          { id: 'all', label: 'Tất cả', count: all.length },
        ]"
      />
      <label
        class="flex h-[42px] items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
      >
        <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
        <input
          v-model="search"
          type="search"
          placeholder="Tìm khách"
          aria-label="Tìm khách"
          class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-sm"
        />
      </label>
      <button v-if="shown.length" type="button" class="chip" @click="set(shown, !everyOn)">
        {{ everyOn ? 'Bỏ hết' : `Chọn hết ${shown.length} người` }}
      </button>
    </div>
    <ul class="mt-2 -mx-2" style="--av: 38px">
      <li v-for="t in shown.slice(0, limit)" :key="t.key">
        <button
          type="button"
          role="checkbox"
          :aria-checked="isPicked(t)"
          class="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-white/5"
          @click="set([t], !isPicked(t))"
        >
          <span
            class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2"
            :class="
              isPicked(t)
                ? 'border-(--chat-main) bg-(--chat-main) text-white'
                : 'border-slate-500 text-transparent'
            "
            ><Check class="h-3 w-3" stroke-width="3.5"
          /></span>
          <BulkFace :platform="platform" :person="t" />
          <span class="min-w-0 flex-1">
            <span class="block truncate font-semibold text-white">{{ t.name || t.to }}</span>
            <span class="block truncate text-xs text-[#93a3b4]">
              <span v-if="isPicked(t) && dropOf(t)" class="text-[#ffc857]">{{
                WHY[dropOf(t) as 'sent' | 'bad']
              }}</span>
              <template v-else>{{ subOf(t) }}</template>
            </span>
          </span>
          <span
            v-for="tag in tagsOf(t)"
            :key="tag.id"
            class="max-w-24 truncate rounded-full px-2 py-0.5 text-[11px] font-semibold text-white"
            :style="{ backgroundColor: `${tag.color}40` }"
            >{{ tag.label }}</span
          >
        </button>
      </li>
    </ul>
    <button
      v-if="shown.length > limit"
      type="button"
      class="pbtn mt-2 w-full"
      @click="limit += PAGE * 3"
    >
      Xem thêm, còn {{ shown.length - limit }} người
    </button>
    <p v-if="!shown.length" class="py-10 text-center text-[13px] text-[#93a3b4]">
      {{ search ? 'Không tìm thấy ai.' : 'Chưa có ai trong mục này.' }}
    </p>
    <template #foot>
      <button type="button" class="pbtn is-main w-full" @click="emit('close')">Xong</button>
    </template>
  </SidePanel>
</template>
