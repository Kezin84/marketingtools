<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2 } from 'lucide-vue-next';
import InfoRow from '@/components/nick/InfoRow.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { directMs, directOn, turnDirectOff, turnDirectOn } from '@/utils/direct';
import { WorkerOutdatedError } from '@/utils/facebookApi';

/** Bật tắt đường thẳng từ máy này tới điện thoại */
const busy = ref(false);
const error = ref('');

const status = computed(() => {
  if (busy.value) return 'Đang thử. Trình duyệt hỏi xin phép thì bấm Cho phép';
  if (!directOn.value) return 'Đang tắt, tin đi đường vòng qua Cloudflare';
  return directMs.value === null
    ? 'Chưa tới thẳng được điện thoại, đang tạm đi đường vòng'
    : `Đang đi thẳng (${directMs.value} ms)`;
});

async function toggle(): Promise<void> {
  error.value = '';
  if (directOn.value) return turnDirectOff();
  busy.value = true;
  try {
    await turnDirectOn();
  } catch (err) {
    const known =
      err instanceof WorkerOutdatedError || !/fetch|abort|timed? ?out/i.test(String(err));
    error.value =
      err instanceof WorkerOutdatedError
        ? 'Cần cài gói mới trên điện thoại mới dùng được phần này'
        : known
          ? (err as Error).message
          : 'Máy này không tới được điện thoại. Mở Tailscale trên cả hai máy, dùng Chrome hoặc Edge, và bấm Cho phép khi trình duyệt hỏi truy cập thiết bị trong mạng.';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="pcard direct-route">
    <InfoRow
      title="Đi thẳng tới điện thoại"
      sub="Gửi tin và tải ảnh qua Tailscale cho nhanh. Mỗi máy bật một lần, không tới được thì tự về đường cũ"
    >
      <SwitchToggle
        :model-value="directOn"
        label="Đi thẳng tới điện thoại"
        :disabled="busy"
        @update:model-value="toggle"
      />
      <template #more>
        <p
          class="direct-status mt-2 flex items-center gap-2 text-[13px] font-semibold"
          :class="directOn && directMs !== null ? 'text-[#7ee0a0]' : 'text-slate-300'"
        >
          <Loader2 v-if="busy" class="h-3.5 w-3.5 animate-spin" /> {{ status }}
        </p>
        <p
          v-if="error"
          role="alert"
          class="mt-2 rounded-xl bg-[#8a5d10]/30 px-3 py-2.5 text-[#ffd685]"
        >
          {{ error }}
        </p>
      </template>
    </InfoRow>
  </section>
</template>
