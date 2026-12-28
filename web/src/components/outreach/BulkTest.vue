<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2, Send } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import { useToastStore } from '@/stores/toast';
import type { BulkNick, BulkVariant } from '@/utils/bulkForm';
import { outreachApi, readPeople, type OutreachPlatform } from '@/utils/outreachApi';

/** Gửi thử cho một người quen. Telegram không cần, tin thử vào thẳng Tin đã lưu. */
const props = defineProps<{
  platform: Exclude<OutreachPlatform, 'page'>;
  /** Các nick đang chạy, gửi được ngay */
  nicks: BulkNick[];
  variant: BulkVariant;
}>();
const emit = defineEmits<{ close: [] }>();

const KEY = `telehub_bulk_test_${props.platform}`;
const HINT = {
  zalo: 'Số điện thoại Zalo, ví dụ 0901234567',
  whatsapp: 'Số WhatsApp, ví dụ 0901234567',
  messenger: 'Link trang cá nhân, ví dụ facebook.com/ten',
  instagram: 'Tên người dùng, ví dụ @ten',
  threads: 'Tên người dùng, ví dụ @ten',
};
const toast = useToastStore();
const to = ref(localStorage.getItem(KEY) || '');
const nick = ref(props.nicks[0]?.id || '');
const busy = ref(false);
const error = ref('');
const person = computed(() => readPeople(props.platform, to.value).people[0]);

async function send(): Promise<void> {
  if (busy.value || !person.value || !nick.value) return;
  busy.value = true;
  error.value = '';
  try {
    const { text, files } = props.variant;
    const { name } = await outreachApi.test({
      platform: props.platform,
      account: nick.value,
      to: person.value.to,
      name: person.value.name,
      variant: { text, files },
    });
    localStorage.setItem(KEY, to.value.trim());
    toast.success(`Đã gửi thử cho ${name || 'người nhận'}.`);
    emit('close');
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <PageDialog title="Gửi thử" sub="Xem tin tới tay khách trông ra sao" @close="emit('close')">
    <form id="bulk-test" class="space-y-4" @submit.prevent="send">
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Gửi cho ai</span>
        <input v-model="to" class="field !text-base lg:!text-sm" :placeholder="HINT[platform]" />
        <span class="mt-1.5 block text-xs text-[#93a3b4]"
          >Nhập một nick khác của bạn. Lần sau mở ra vẫn còn.</span
        >
      </label>
      <fieldset v-if="nicks.length > 1">
        <legend class="mb-1.5 font-semibold text-white">Gửi bằng nick</legend>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="n in nicks"
            :key="n.id"
            type="button"
            class="chip max-w-full"
            :class="nick === n.id ? 'is-on' : ''"
            :aria-pressed="nick === n.id"
            @click="nick = n.id"
          >
            <span class="truncate">{{ n.name }}</span>
          </button>
        </div>
      </fieldset>
      <p v-if="error" role="alert" class="text-[13px] break-words text-[#ffb4a8]">{{ error }}</p>
    </form>
    <template #foot>
      <button
        type="submit"
        form="bulk-test"
        class="pbtn is-main w-full"
        :disabled="busy || !person || !nick"
      >
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        <Send v-else class="h-4 w-4" /> Gửi thử
      </button>
    </template>
  </PageDialog>
</template>
