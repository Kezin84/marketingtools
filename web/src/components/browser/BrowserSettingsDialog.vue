<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2, Minus, Plus } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';

/** Cài đặt chung: chạy mấy hồ sơ cùng lúc, hiện hay ẩn cửa sổ. */
const emit = defineEmits<{ close: [] }>();
const store = usePcBrowserStore();
const toast = useToastStore();
const many = ref(store.settings?.concurrency || 1);
const visible = ref(!store.settings?.headless);
const autoClose = ref(store.settings?.remoteAutoClose !== false);
const busy = ref(false);
const sys = computed(() => store.state?.system);
const advised = computed(() => sys.value?.recommendedConcurrency || 1);
async function save(): Promise<void> {
  busy.value = true;
  try {
    await store.saveSettings({
      concurrency: many.value,
      headless: !visible.value,
      ...(store.canRemote ? { remoteAutoClose: autoClose.value } : {}),
    });
    toast.success('Đã lưu');
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <PageDialog title="Cài đặt chạy" sub="Áp dụng cho mọi hồ sơ" @close="emit('close')">
    <div class="space-y-5">
      <div class="flex items-center justify-between gap-4">
        <div>
          <p class="font-semibold text-white">Chạy cùng lúc</p>
          <p class="text-[13px] text-[#93a3b4]">
            Máy bạn có {{ sys?.totalRamGb }} GB RAM, nên để tối đa {{ advised }} hồ sơ. Nhiều hơn
            thì xếp hàng chờ.
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-1 rounded-xl bg-[#0e1621] p-1">
          <button
            type="button"
            class="icon-btn"
            aria-label="Bớt"
            :disabled="many <= 1"
            @click="many--"
          >
            <Minus class="h-4 w-4" />
          </button>
          <span class="w-7 text-center text-base font-bold text-white tabular-nums">{{
            many
          }}</span>
          <button
            type="button"
            class="icon-btn"
            aria-label="Thêm"
            :disabled="many >= 20"
            @click="many++"
          >
            <Plus class="h-4 w-4" />
          </button>
        </div>
      </div>
      <p
        v-if="many > advised + 1"
        class="rounded-xl bg-[#3a301c] px-3 py-2 text-[13px] text-[#ffc857]"
      >
        Mở {{ many }} hồ sơ cùng lúc cần khoảng {{ Math.round(many * 4.5) / 10 }} GB RAM, máy có thể
        bị chậm.
      </p>
      <div class="flex items-center justify-between gap-4">
        <div>
          <p class="font-semibold text-white">Hiện cửa sổ trên PC</p>
          <p class="text-[13px] text-[#93a3b4]">
            Nên bật, trang web ít nghi hơn. Tắt thì kịch bản chạy ngầm.
          </p>
        </div>
        <SwitchToggle v-model="visible" label="Hiện cửa sổ trên PC" />
      </div>
      <div v-if="store.canRemote" class="flex items-center justify-between gap-4">
        <div>
          <p class="font-semibold text-white">Tự đóng khi bỏ quên</p>
          <p class="text-[13px] text-[#93a3b4]">
            Hồ sơ mở ẩn để điều khiển từ điện thoại, 10 phút không ai xem thì đóng cho nhẹ máy.
          </p>
        </div>
        <SwitchToggle v-model="autoClose" label="Tự đóng khi bỏ quên" />
      </div>
    </div>
    <template #foot>
      <button type="button" class="pbtn is-main w-full" :disabled="busy" @click="save">
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        Lưu
      </button>
    </template>
  </PageDialog>
</template>
