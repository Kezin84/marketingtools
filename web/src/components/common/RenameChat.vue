<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Loader2, RotateCcw } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useChatNamesStore } from '@/stores/chatNames';
import { useToastStore } from '@/stores/toast';
import { CRM_PLATFORM_NAMES, crmPlatformOf, type CrmTarget } from '@/utils/crmTarget';

/** Hộp đổi tên cuộc trò chuyện. Nền tảng cho đổi thì đổi trên đó luôn, không thì chỉ đổi trên SUPER SONAI. */
const props = defineProps<{ target: CrmTarget }>();
const emit = defineEmits<{ close: [] }>();

const names = useChatNamesStore();
const toast = useToastStore();

const entry = computed(() => names.names[props.target.convId]);
/** Zalo giữ tên gợi nhớ thì tên đang thấy có thể không còn là tên gốc */
const realName = computed(() =>
  entry.value?.shared ? entry.value.was || props.target.chatTitle : props.target.chatTitle
);
const platform = crmPlatformOf(props.target.convId);
const service = platform === 'page' ? 'Facebook' : CRM_PLATFORM_NAMES[platform];
const isGroup = props.target.chatType !== 'private';
const isBot =
  platform === 'telegram' &&
  (props.target.chatId === '777000' || /bot$/i.test(props.target.chatUsername || ''));
const groupWord = props.target.chatType === 'channel' ? 'kênh' : 'nhóm';

/** Nền tảng nào cho đổi tên cuộc trò chuyện này */
const canChange = isGroup
  ? platform !== 'threads' && platform !== 'page'
  : (platform === 'telegram' || platform === 'zalo') && !isBot;

const field = ref<HTMLInputElement | null>(null);
const name = ref(names.of(props.target.convId, props.target.chatTitle));
const everywhere = ref(canChange);
const saving = ref(false);
const clean = computed(() => name.value.replace(/\s+/g, ' ').trim());
const forAll = computed(() => canChange && everywhere.value && isGroup);
/** Tên vẫn như cũ. Trừ lúc tên mới chỉ có trên SUPER SONAI mà giờ muốn đổi luôn trên nền tảng */
const same = computed(
  () =>
    clean.value === names.of(props.target.convId, props.target.chatTitle) &&
    (!entry.value || entry.value.shared || !canChange || !everywhere.value)
);

const hint = computed(() => {
  if (!canChange) {
    return `${service} không cho đổi tên ${isGroup ? 'nhóm' : isBot ? 'bot' : 'khách'} từ đây, nên tên này chỉ hiện trên SUPER SONAI.`;
  }
  if (!everywhere.value) return 'Tên mới chỉ hiện trên SUPER SONAI.';
  if (isGroup) return `Mọi người trong ${groupWord} đều thấy tên mới.`;
  return platform === 'telegram'
    ? 'Khách được lưu vào danh bạ Telegram của nick này với tên mới. Khách không thấy tên bạn đặt.'
    : 'Đổi tên gợi nhớ trên Zalo của nick này. Khách không thấy tên bạn đặt.';
});

onMounted(() => {
  field.value?.focus();
  field.value?.select();
});

function close(): void {
  if (!saving.value) emit('close');
}
async function send(value: string, all: boolean): Promise<void> {
  if (saving.value) return;
  saving.value = true;
  try {
    const { changed, reason } = await names.rename(props.target, value, all);
    if (!value) toast.success('Đã về tên gốc');
    else if (changed) toast.success(`Đã đổi tên trên ${service} và SUPER SONAI`);
    else if (all) {
      toast.push(
        `${service} chưa cho đổi${reason ? `, vì ${reason}` : ''}. Tên mới chỉ hiện trên SUPER SONAI.`,
        'info',
        8000
      );
    } else toast.success('Đã đổi tên trên SUPER SONAI');
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}
function save(): void {
  if (clean.value && !same.value) void send(clean.value, canChange && everywhere.value);
}
</script>

<template>
  <PageDialog
    :title="isGroup ? `Đổi tên ${groupWord}` : 'Đổi tên cuộc trò chuyện'"
    :sub="`${service}, ${platform === 'page' ? 'Trang' : 'nick'} ${target.accountNick}`"
    @close="close"
  >
    <form id="rename-form" class="space-y-3.5" @submit.prevent="save">
      <label class="block text-[13px] text-[#93a3b4]">
        Tên mới
        <input
          ref="field"
          v-model="name"
          type="text"
          maxlength="100"
          autocomplete="off"
          class="field mt-1.5"
        />
      </label>
      <div v-if="canChange" class="flex items-center gap-3">
        <span class="min-w-0 flex-1 text-[14px] text-slate-100">Đổi luôn trên {{ service }}</span>
        <SwitchToggle v-model="everywhere" :label="`Đổi luôn trên ${service}`" :disabled="saving" />
      </div>
      <p
        class="text-[13px] leading-relaxed"
        :class="forAll ? 'text-[#ffc857]' : 'text-[#93a3b4]'"
        aria-live="polite"
      >
        {{ hint }}
      </p>
      <div v-if="entry" class="flex items-center gap-3 rounded-xl bg-[#0e1621] px-3 py-2">
        <p class="min-w-0 flex-1 truncate text-[13px] text-[#93a3b4]">
          Tên gốc: <span class="text-slate-100">{{ realName }}</span>
        </p>
        <button type="button" class="pbtn shrink-0" :disabled="saving" @click="send('', false)">
          <RotateCcw class="h-4 w-4" /> Về tên gốc
        </button>
      </div>
    </form>
    <template #foot>
      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" :disabled="saving" @click="close">Thôi</button>
        <button
          type="submit"
          form="rename-form"
          class="pbtn is-main"
          :disabled="!clean || same || saving"
        >
          <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
          {{ forAll ? `Đổi tên cho cả ${groupWord}` : 'Lưu tên' }}
        </button>
      </div>
    </template>
  </PageDialog>
</template>
