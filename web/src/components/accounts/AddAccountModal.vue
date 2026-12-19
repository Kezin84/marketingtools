<script setup lang="ts">
import { ref } from 'vue';
import { Loader2, X } from 'lucide-vue-next';
import { useToastStore } from '@/stores/toast';
import { dispatchWorkerCommand } from '@/utils/commands';

defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const toast = useToastStore();
const busy = ref(false);
const nick = ref('');
const phone = ref('+84');
const apiId = ref('');
const apiHash = ref('');
const color = ref('#0ea5e9');
const deviceModel = ref('Desktop Windows 11');

const presetColors = [
  '#3b82f6',
  '#10b981',
  '#f97316',
  '#ec4899',
  '#8b5cf6',
  '#06b6d4',
  '#eab308',
  '#ef4444',
];

async function submit() {
  if (!nick.value.trim() || !phone.value.trim() || !apiId.value || !apiHash.value.trim()) return;
  busy.value = true;
  try {
    await dispatchWorkerCommand('add_account', {
      nick: nick.value.trim(),
      phone: phone.value.trim(),
      apiId: Number(apiId.value),
      apiHash: apiHash.value.trim(),
      color: color.value,
      deviceModel: deviceModel.value.trim() || 'Desktop Windows 11',
    });
    toast.success(`Đã thêm & mã hoá tài khoản ${nick.value.trim()} vào Worker vault.`);
    nick.value = '';
    phone.value = '+84';
    apiId.value = '';
    apiHash.value = '';
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    @click.self="emit('close')"
  >
    <div class="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
      <div class="flex items-center justify-between border-b border-slate-800 px-5 py-4">
        <h3 class="text-sm font-bold text-white">Thêm tài khoản Telegram mới</h3>
        <button type="button" class="text-slate-400 hover:text-white" @click="emit('close')">
          <X class="h-4 w-4" />
        </button>
      </div>

      <form class="space-y-3.5 p-5 text-xs" @submit.prevent="submit">
        <div>
          <label class="mb-1 block text-slate-400">Tên gợi nhớ (Nick / Brand)</label>
          <input
            v-model="nick"
            required
            placeholder="VD: Bếp Nhà Làm"
            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
          />
        </div>
        <div>
          <label class="mb-1 block text-slate-400">Số điện thoại (kèm mã quốc gia)</label>
          <input
            v-model="phone"
            required
            placeholder="+849xxxxxxxx"
            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
          />
        </div>
        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <label class="mb-1 block text-slate-400">api_id</label>
            <input
              v-model="apiId"
              type="number"
              required
              class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label class="mb-1 block text-slate-400">Tên thiết bị giả lập</label>
            <input
              v-model="deviceModel"
              class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
        </div>
        <div>
          <label class="mb-1 block text-slate-400">api_hash (chỉ lưu mã hoá tại Worker)</label>
          <input
            v-model="apiHash"
            required
            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
          />
        </div>
        <div>
          <label class="mb-1.5 block text-slate-400">Màu nhận diện trên Inbox</label>
          <div class="flex gap-2">
            <button
              v-for="c in presetColors"
              :key="c"
              type="button"
              class="h-6 w-6 rounded-full transition"
              :style="{ backgroundColor: c }"
              :class="color === c ? 'ring-2 ring-white ring-offset-2 ring-offset-slate-900' : ''"
              @click="color = c"
            />
          </div>
        </div>

        <button
          type="submit"
          :disabled="busy"
          class="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-400 disabled:opacity-50"
        >
          <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
          <span>Lưu tài khoản</span>
        </button>
      </form>
    </div>
  </div>
</template>
