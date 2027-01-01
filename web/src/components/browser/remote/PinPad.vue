<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Delete, Loader2 } from 'lucide-vue-next';

/** Bàn phím nhập mã PIN 6 số. Đủ 6 số thì tự gửi, máy tính thì gõ thẳng bằng phím số. */
const props = defineProps<{
  title: string;
  sub?: string;
  /** Lời báo sai mã */
  note?: string;
  busy?: boolean;
  /** Nhập sai nhiều lần, tới lúc này mới được nhập tiếp */
  waitUntil?: number;
  /** Chỗ thấp mà rộng: chữ nằm bên trái, phím số bên phải */
  wide?: boolean;
}>();
const emit = defineEmits<{ done: [pin: string] }>();

const LENGTH = 6;
const pin = ref('');
const now = ref(Date.now());
const timer = window.setInterval(() => (now.value = Date.now()), 500);
const left = computed(() => Math.max(0, Math.ceil(((props.waitUntil || 0) - now.value) / 1000)));
const clock = computed(
  () => `${Math.floor(left.value / 60)}:${String(left.value % 60).padStart(2, '0')}`
);
const off = computed(() => props.busy || left.value > 0);

function add(digit: string): void {
  if (off.value || pin.value.length >= LENGTH) return;
  pin.value += digit;
  if (pin.value.length === LENGTH) emit('done', pin.value);
}
function back(): void {
  if (!off.value) pin.value = pin.value.slice(0, -1);
}
// Sang bước khác, hoặc vừa nhập sai, thì nhập lại từ đầu
watch([() => props.title, () => props.note, () => props.busy], () => {
  if (!props.busy) pin.value = '';
});
function onKey(e: KeyboardEvent): void {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^[0-9]$/.test(e.key)) add(e.key);
  else if (e.key === 'Backspace') back();
  else return;
  e.preventDefault();
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  window.clearInterval(timer);
});
</script>

<template>
  <div
    class="flex items-center justify-center"
    :class="wide ? 'flex-row gap-10' : 'flex-col gap-5'"
  >
    <div class="flex flex-col items-center gap-3 text-center" :class="wide ? 'w-56' : ''">
      <p class="text-[17px] font-bold text-white">{{ title }}</p>
      <p v-if="sub" class="max-w-xs text-[13px] text-[#a9b8c7]">{{ sub }}</p>
      <div class="flex h-5 items-center gap-3.5" role="status">
        <Loader2 v-if="busy" class="h-5 w-5 animate-spin text-[#8fd0ff]" />
        <template v-else>
          <span class="sr-only">Đã nhập {{ pin.length }} trên {{ LENGTH }} số</span>
          <span
            v-for="n in LENGTH"
            :key="n"
            aria-hidden="true"
            class="h-3.5 w-3.5 rounded-full border-2"
            :class="
              n <= pin.length ? 'border-[#8fd0ff] bg-[#8fd0ff]' : 'border-[#5f7183] bg-transparent'
            "
          />
        </template>
      </div>
      <p class="min-h-5 max-w-xs text-[13px] font-semibold text-[#ffb4a8]" role="alert">
        {{ left ? `Nhập sai nhiều lần, chờ ${clock} rồi thử lại` : note }}
      </p>
    </div>
    <div class="grid grid-cols-3 gap-2.5">
      <button
        v-for="n in ['1', '2', '3', '4', '5', '6', '7', '8', '9']"
        :key="n"
        type="button"
        class="num"
        :class="wide ? 'is-low' : ''"
        :disabled="off"
        @click="add(n)"
      >
        {{ n }}
      </button>
      <span />
      <button
        type="button"
        class="num"
        :class="wide ? 'is-low' : ''"
        :disabled="off"
        @click="add('0')"
      >
        0
      </button>
      <button
        type="button"
        class="num !bg-transparent"
        :class="wide ? 'is-low' : ''"
        aria-label="Xoá số vừa nhập"
        :disabled="off || !pin"
        @click="back"
      >
        <Delete class="h-6 w-6" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.num {
  display: flex;
  width: 84px;
  height: 58px;
  align-items: center;
  justify-content: center;
  border-radius: 18px;
  background: #22303d;
  color: #fff;
  font-size: 23px;
  font-weight: 600;
  touch-action: manipulation;
  user-select: none;
  cursor: pointer;
}
.num.is-low {
  height: 50px;
}
.num:hover {
  background: #2b3a49;
}
.num:active {
  background: #3f76b0;
}
.num:disabled {
  opacity: 0.4;
  pointer-events: none;
}
</style>
