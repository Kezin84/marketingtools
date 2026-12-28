<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2, UserPlus } from 'lucide-vue-next';
import NickBody from '@/components/nick/NickBody.vue';
import { useToastStore } from '@/stores/toast';
import { longestSpin } from '@/utils/spintax';
import { zaloFriendApi } from '@/utils/zaloApi';
import {
  firstFriendMessage,
  MAX_FRIEND_MESSAGE,
  readPhones,
  saveFriendMessage,
} from '@/utils/zaloFriend';
import type { FriendQueues } from '@/utils/zaloFriendQueue';

/** Dán nhiều số rồi đưa vào hàng chờ gửi lời mời. */
const props = defineProps<{ nick: string; queues: FriendQueues }>();
/** Danh sách đang dán dở, trang giữ để đổi nick không bị mất */
const text = defineModel<string>({ required: true });
const emit = defineEmits<{ added: [] }>();
const GAP_KEY = 'telehub_zalo_friend_gap';
const toast = useToastStore();
const { busy, error, open, waiting, run } = props.queues;

const [savedMin, savedMax] = (localStorage.getItem(GAP_KEY) || '').split('-').map(Number);
const min = ref<number | ''>(savedMin || 5);
const max = ref<number | ''>(savedMax || 10);
const message = ref(firstFriendMessage(props.nick, true));
/** Có {câu 1|câu 2} thì mỗi người chỉ nhận một câu, nên tính câu dài nhất */
const length = computed(() => longestSpin(message.value.trim()).length);
const parsed = computed(() => readPhones(text.value));
const gapOk = computed(
  () =>
    Number(min.value) >= 1 && Number(max.value) >= Number(min.value) && Number(max.value) <= 1440
);
const estimate = computed(() => {
  const gaps = parsed.value.phones.length + waiting.value - 1;
  if (!gapOk.value || gaps < 1) return '';
  const m = Math.max(1, Math.round((gaps * (Number(min.value) + Number(max.value))) / 2));
  const h = Math.floor(m / 60);
  return h ? `${h} giờ${m % 60 ? ` ${m % 60} phút` : ''}` : `${m} phút`;
});
const problem = computed(() => {
  if (!parsed.value.phones.length) return 'Chưa có số nào';
  if (length.value > MAX_FRIEND_MESSAGE) return `Lời nhắn tối đa ${MAX_FRIEND_MESSAGE} chữ`;
  return gapOk.value ? '' : 'Khoảng nghỉ từ 1 tới 1440 phút';
});

async function start(): Promise<void> {
  if (problem.value) return;
  const gap = { minMinutes: Number(min.value), maxMinutes: Number(max.value) };
  const body = message.value.trim();
  const { phones } = parsed.value;
  if (!(await run(() => zaloFriendApi.addBatch(props.nick, { phones, message: body, ...gap }))))
    return;
  saveFriendMessage(props.nick, body, true);
  localStorage.setItem(GAP_KEY, `${gap.minMinutes}-${gap.maxMinutes}`);
  text.value = '';
  toast.success(`Đã thêm ${phones.length} số vào hàng chờ`);
  emit('added');
}
</script>

<template>
  <NickBody>
    <section class="pcard">
      <label class="block">
        <span class="flex items-center gap-2 font-semibold text-white">
          <span class="flex-1">Số điện thoại</span>
          <span class="text-[13px] font-normal text-[#93a3b4]">{{ parsed.phones.length }} số</span>
        </span>
        <textarea
          v-model="text"
          rows="8"
          placeholder="Mỗi dòng một số, có kèm tên cũng được"
          class="field mt-2.5 resize-y leading-relaxed"
        />
      </label>
      <p v-if="parsed.unread" class="mt-1.5 text-[13px] text-[#ffc857]">
        {{ parsed.unread }} dòng không đọc được số, sẽ bỏ qua.
      </p>
    </section>
    <section class="pcard">
      <label class="block">
        <span class="flex items-center gap-2 font-semibold text-white">
          <span class="flex-1">Lời nhắn</span>
          <span
            class="text-[13px] font-normal tabular-nums"
            :class="length > MAX_FRIEND_MESSAGE ? 'text-[#ffb4a8]' : 'text-[#93a3b4]'"
            >{{ length }}/{{ MAX_FRIEND_MESSAGE }}</span
          >
        </span>
        <textarea
          v-model="message"
          data-spin="many"
          data-spin-max="150"
          rows="3"
          maxlength="1200"
          class="field mt-2.5 resize-none"
        />
      </label>
    </section>
    <section class="pcard">
      <h3 class="font-semibold text-white">Nghỉ giữa hai số</h3>
      <div class="mt-2.5 flex flex-wrap items-center gap-2">
        Từ
        <input
          v-model.number="min"
          type="number"
          inputmode="decimal"
          min="1"
          max="1440"
          step="any"
          aria-label="Ít nhất bao nhiêu phút"
          class="field !w-20 text-center"
        />
        đến
        <input
          v-model.number="max"
          type="number"
          inputmode="decimal"
          min="1"
          max="1440"
          step="any"
          aria-label="Nhiều nhất bao nhiêu phút"
          class="field !w-20 text-center"
        />
        phút, mỗi lần một khác
      </div>
    </section>
    <p v-if="error" role="alert" class="rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[#ffb4a8]">
      {{ error }}
    </p>
  </NickBody>
  <footer
    class="flex shrink-0 items-center gap-3 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4"
  >
    <p class="min-w-0 flex-1 text-[13px] text-[#93a3b4]">
      {{
        problem || (estimate ? `Gửi hết khoảng ${estimate}` : 'Điện thoại tự gửi, tắt web vẫn chạy')
      }}
    </p>
    <button type="button" class="pbtn is-main" :disabled="busy || Boolean(problem)" @click="start">
      <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
      <UserPlus v-else class="h-4 w-4" />
      {{ open.length ? 'Thêm vào hàng chờ' : 'Bắt đầu gửi' }}
    </button>
  </footer>
</template>
