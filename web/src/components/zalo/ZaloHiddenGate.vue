<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Loader2, Lock, LockOpen } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import { useZaloChatStore } from '@/stores/zaloChat';

/** Ô nhập mã PIN trò chuyện ẩn của từng nick, mỗi nick một mã riêng như trong app Zalo. */
const props = defineProps<{
  nicks: Array<{ id: string; name: string; avatarUrl: string; phase: string }>;
}>();

const PIN_LENGTH = 4;
const chat = useZaloChatStore();
const pins = ref<Record<string, string>>({});
const errors = ref<Record<string, string>>({});
const busy = ref<Record<string, boolean>>({});

function focusLocked(except = ''): void {
  const n = props.nicks.find((x) => x.id !== except && !chat.isUnlocked(x.id));
  if (n) document.getElementById(`zalo-pin-${n.id}`)?.focus();
}
onMounted(() => focusLocked());

function clean(id: string, e: Event): void {
  const input = e.target as HTMLInputElement;
  const pin = input.value.replace(/\D/g, '').slice(0, PIN_LENGTH);
  input.value = pin;
  pins.value[id] = pin;
  if (pin) errors.value[id] = '';
  if (pin.length === PIN_LENGTH) void submit(id, input);
}

async function submit(id: string, input: HTMLInputElement): Promise<void> {
  if (busy.value[id]) return;
  busy.value[id] = true;
  try {
    await chat.unlock(id, pins.value[id]);
    errors.value[id] = '';
    // Đang xem mọi nick: nhảy sang ô của nick còn khóa kế tiếp
    focusLocked(id);
  } catch (err) {
    errors.value[id] = (err as Error).message;
  } finally {
    pins.value[id] = '';
    input.value = '';
    busy.value[id] = false;
  }
}
</script>

<template>
  <div class="space-y-2 p-2">
    <template v-for="n in nicks" :key="n.id">
      <div
        v-if="chat.isUnlocked(n.id)"
        class="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5 py-1.5 pr-1.5 pl-2.5 text-xs"
      >
        <LockOpen class="h-3.5 w-3.5 shrink-0 text-emerald-400" />
        <span class="min-w-0 flex-1 truncate text-slate-200">{{ n.name }}: đã mở khóa</span>
        <button
          type="button"
          class="shrink-0 rounded-lg px-2.5 py-1.5 font-semibold text-slate-300 transition hover:bg-white/8 hover:text-white"
          :aria-label="`Khóa lại trò chuyện ẩn của ${n.name}`"
          @click="chat.lock(n.id)"
        >
          Khóa lại
        </button>
      </div>
      <div v-else class="rounded-xl border border-white/10 bg-[#0e1621] p-3">
        <div class="flex items-center gap-2.5">
          <AccountPicture :src="n.avatarUrl" :name="n.name" size="sm" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-xs font-bold text-white">{{ n.name }}</p>
            <label
              :for="`zalo-pin-${n.id}`"
              class="flex items-center gap-1 text-[11px] text-[#93a3b4]"
            >
              <Lock class="h-3 w-3 shrink-0" /> Mã PIN ẩn của nick này
            </label>
          </div>
          <span class="relative shrink-0">
            <!-- Không dùng type=password để trình duyệt khỏi hỏi lưu mật khẩu -->
            <input
              :id="`zalo-pin-${n.id}`"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              :maxlength="PIN_LENGTH"
              :readonly="busy[n.id]"
              :aria-invalid="Boolean(errors[n.id])"
              :aria-describedby="errors[n.id] ? `zalo-pin-error-${n.id}` : undefined"
              placeholder="••••"
              class="w-20 rounded-lg border bg-[#0e1621] py-2 text-center text-base font-bold tracking-[0.35em] text-white outline-none [-webkit-text-security:disc] placeholder:text-[#7f8fa0] focus:border-(--chat-main)"
              :class="errors[n.id] ? 'border-rose-500/70' : 'border-white/10'"
              @input="clean(n.id, $event)"
            />
            <span
              v-if="busy[n.id]"
              class="absolute inset-0 flex items-center justify-center rounded-lg bg-[#0e1621]/80"
            >
              <Loader2 class="h-4 w-4 animate-spin text-(--chat-tick)" />
            </span>
          </span>
        </div>
        <p
          v-if="errors[n.id]"
          :id="`zalo-pin-error-${n.id}`"
          role="alert"
          class="mt-2 text-[11px] text-rose-300"
        >
          {{ errors[n.id] }}
        </p>
      </div>
    </template>
  </div>
</template>
