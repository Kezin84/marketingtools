<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { CopyCheck, Minus, Plus, ShieldAlert } from 'lucide-vue-next';
import NumberPair from '@/components/browser/NumberPair.vue';
import WaySwitch from '@/components/people/WaySwitch.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import TimeInput24 from '@/components/common/TimeInput24.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { usePeopleStore } from '@/stores/people';
import { useToastStore } from '@/stores/toast';
import { PEOPLE_LIMITS, type InviteRules } from '@/utils/peopleApi';
import { clockOf, minuteOf } from '@/utils/peoplePlan';

/** Cách mời của một nick. Chỉnh xong tự lưu. */
const props = defineProps<{ nick: string }>();
const store = usePeopleStore();
const personal = useFacebookPersonalStore();
const confirm = useConfirmStore();
const toast = useToastStore();

const read = (): InviteRules => {
  const { way, minMin, maxMin, from, to, limitOn, limit, grow } = store.queueOf(props.nick);
  return { way, minMin, maxMin, from, to, limitOn, limit, grow };
};
const draft = ref<InviteRules>(read());
const same = (a: InviteRules, b: InviteRules): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Bản đang có trên điện thoại */
const kept = computed(read);
let timer = 0;
let saving = false;
watch(kept, (now, old) => {
  // Đang chỉnh dở thì không để bản cũ từ điện thoại đè lên
  if (!same(now, old) && !timer && !saving) draft.value = { ...now };
});
const badHours = computed(() => draft.value.to <= draft.value.from);
watch(
  draft,
  (d) => {
    window.clearTimeout(timer);
    timer = 0;
    if (same(d, kept.value) || badHours.value) return;
    timer = window.setTimeout(() => void save(), 700);
  },
  { deep: true }
);
async function save(): Promise<void> {
  window.clearTimeout(timer);
  timer = 0;
  if (saving || badHours.value || same(draft.value, kept.value)) return;
  if (store.acting) {
    timer = window.setTimeout(() => void save(), 400);
    return;
  }
  saving = true;
  const sent = { ...draft.value };
  const ok = await store.setRules([props.nick], sent);
  saving = false;
  // Không lưu được, ví dụ máy tính chưa mở, thì trả lại như cũ
  if (!ok) draft.value = read();
  else if (!same(draft.value, sent)) void save();
}
onBeforeUnmount(() => void save());

const time = (key: 'from' | 'to') =>
  computed({
    get: () => clockOf(draft.value[key]),
    set: (v: string | undefined) => (draft.value[key] = minuteOf(v || '00:00')),
  });
const from = time('from');
const to = time('to');
const setLimit = (n: number): void => {
  draft.value.limit = Math.max(1, Math.min(PEOPLE_LIMITS.maxPerDay, Math.round(n) || 1));
};

async function useForAll(): Promise<void> {
  const nicks = personal.accounts.map((a) => a.id);
  const ok = await confirm.ask({
    title: `Dùng cách mời này cho cả ${nicks.length} nick?`,
    message: 'Khoảng nghỉ, khung giờ và giới hạn của các nick khác sẽ đổi theo nick này.',
    confirmText: 'Dùng cho mọi nick',
    variant: 'primary',
  });
  if (!ok) return;
  window.clearTimeout(timer);
  timer = 0;
  // Mỗi nick vẫn giữ cách chạy của nó, vì không phải nick nào cũng có hồ sơ trên máy tính
  const groups = (['phone', 'pc'] as const).map((way) => ({
    way,
    nicks: nicks.filter(
      (id) => (id === props.nick ? draft.value.way : store.queueOf(id).way) === way
    ),
  }));
  for (const g of groups) {
    if (g.nicks.length && !(await store.setRules(g.nicks, { ...draft.value, way: g.way }))) return;
  }
  toast.success('Đã dùng cho mọi nick');
}
</script>

<template>
  <div class="space-y-4 text-sm">
    <WaySwitch v-model="draft.way" />
    <div class="space-y-4 border-t border-white/8 pt-4">
      <div>
        <NumberPair
          v-model:from="draft.minMin"
          v-model:to="draft.maxMin"
          label="Nghỉ giữa hai lời mời"
          unit="phút"
          :min="PEOPLE_LIMITS.minGap"
          :max="PEOPLE_LIMITS.maxGap"
        />
        <p class="mt-1.5 text-[13px] text-[#93a3b4]">
          Mỗi lần nghỉ một số khác nhau trong khoảng này
        </p>
      </div>
      <div>
        <p class="mb-1.5 font-semibold text-white">Chỉ mời trong khung giờ</p>
        <div class="flex items-center gap-2 text-[#93a3b4]">
          <TimeInput24 v-model="from" class="field !w-auto" />
          tới
          <TimeInput24 v-model="to" class="field !w-auto" />
        </div>
        <p v-if="badHours" role="alert" class="mt-1.5 text-[13px] text-[#ffc857]">
          Giờ kết thúc phải sau giờ bắt đầu.
        </p>
      </div>
    </div>
    <div class="space-y-3.5 border-t border-white/8 pt-4">
      <div class="flex items-center gap-3">
        <div class="min-w-0 flex-1">
          <p class="font-semibold text-white">Giới hạn mỗi ngày</p>
          <p class="text-[13px] text-[#93a3b4]">Tắt thì mời hết hàng chờ</p>
        </div>
        <SwitchToggle v-model="draft.limitOn" label="Giới hạn mỗi ngày" />
      </div>
      <template v-if="draft.limitOn">
        <div class="flex items-center gap-1.5">
          <p class="min-w-0 flex-1">Tối đa</p>
          <button
            type="button"
            class="icon-btn"
            aria-label="Bớt một người"
            :disabled="draft.limit <= 1"
            @click="setLimit(draft.limit - 1)"
          >
            <Minus class="h-4 w-4" />
          </button>
          <input
            type="number"
            class="field !w-16 text-center tabular-nums"
            min="1"
            :max="PEOPLE_LIMITS.maxPerDay"
            :value="draft.limit"
            aria-label="Số người tối đa mỗi ngày"
            @change="setLimit(Number(($event.target as HTMLInputElement).value))"
          />
          <button
            type="button"
            class="icon-btn"
            aria-label="Thêm một người"
            :disabled="draft.limit >= PEOPLE_LIMITS.maxPerDay"
            @click="setLimit(draft.limit + 1)"
          >
            <Plus class="h-4 w-4" />
          </button>
          <span class="text-[#93a3b4]">người</span>
        </div>
        <div class="flex items-center gap-3">
          <div class="min-w-0 flex-1">
            <p class="font-semibold text-white">Tự tăng dần</p>
            <p class="text-[13px] text-[#93a3b4]">Mỗi tuần thêm 2 người, tới 20 thì thôi</p>
          </div>
          <SwitchToggle v-model="draft.grow" label="Tự tăng dần" />
        </div>
      </template>
      <p v-else class="text-[13px] text-[#ffc857]">
        Mời nhiều người trong một ngày thì nick dễ bị Facebook chặn hơn.
      </p>
    </div>
    <p class="flex gap-2.5 border-t border-white/8 pt-4 text-[13px] leading-relaxed text-[#93a3b4]">
      <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-[#ffc857]" />
      Facebook chặn hoặc bắt xác minh thì tự dừng và báo bạn.
    </p>
    <button
      v-if="personal.accounts.length > 1"
      type="button"
      class="pbtn w-full"
      :disabled="badHours || store.acting"
      @click="useForAll"
    >
      <CopyCheck class="h-4 w-4" /> Dùng cho mọi nick
    </button>
  </div>
</template>
