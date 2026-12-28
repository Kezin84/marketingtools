<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Loader2, Search, Users, X } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import { useZaloChatStore } from '@/stores/zaloChat';
import { zaloChatApi, type ZaloContact } from '@/utils/zaloApi';

/** Chọn bạn bè hoặc nhóm để nhắn. */
const props = defineProps<{
  nicks: Array<{ id: string; name: string; avatarUrl: string }>;
  account: string;
}>();
const emit = defineEmits<{ close: [] }>();

const MAX_SHOWN = 100;
const KINDS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'u', label: 'Bạn bè' },
  { id: 'g', label: 'Nhóm' },
] as const;

const chatStore = useZaloChatStore();
const nick = ref(props.account);
const kind = ref<(typeof KINDS)[number]['id']>('all');
const search = ref('');
const searchRef = ref<HTMLInputElement | null>(null);
const contacts = ref<ZaloContact[]>([]);
const loading = ref(false);
const opening = ref('');
const error = ref('');

const normalize = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();

const found = computed(() => {
  const q = normalize(search.value.trim());
  return contacts.value.filter(
    (c) =>
      (kind.value === 'all' || c.chat.startsWith(kind.value)) &&
      (!q || normalize(c.name).includes(q))
  );
});

async function load(): Promise<void> {
  const id = nick.value;
  loading.value = true;
  error.value = '';
  contacts.value = [];
  try {
    const list = await zaloChatApi.contacts(id);
    if (nick.value === id) contacts.value = list;
  } catch (err) {
    if (nick.value === id) error.value = (err as Error).message;
  } finally {
    if (nick.value === id) loading.value = false;
  }
}
watch(nick, load, { immediate: true });

async function pick(c: ZaloContact): Promise<void> {
  if (opening.value) return;
  opening.value = c.chat;
  error.value = '';
  try {
    await chatStore.open(nick.value, c.chat);
    emit('close');
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    opening.value = '';
  }
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') emit('close');
}
onMounted(() => {
  window.addEventListener('keydown', onKey);
  if (window.matchMedia('(pointer: fine)').matches) searchRef.value?.focus();
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-40 flex items-end justify-center bg-black/65 sm:items-center sm:p-4"
      @click.self="emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Nhắn người khác"
        class="flex h-[85dvh] w-full max-w-md flex-col rounded-t-3xl border border-white/10 bg-[#0e1621] sm:h-[min(640px,85dvh)] sm:rounded-3xl"
      >
        <div class="shrink-0 space-y-3 border-b border-white/10 p-4">
          <div class="flex items-center justify-between">
            <h2 class="text-sm font-bold text-white">Nhắn người khác</h2>
            <button
              type="button"
              class="rounded-lg p-1.5 text-[#93a3b4] hover:bg-white/8 hover:text-white"
              aria-label="Đóng"
              @click="emit('close')"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
          <div v-if="nicks.length > 1">
            <p class="mb-1.5 text-xs text-[#93a3b4]">Nhắn bằng nick</p>
            <div class="flex gap-1.5 overflow-x-auto pb-1 lg:max-h-[72px] lg:flex-wrap">
              <button
                v-for="n in nicks"
                :key="n.id"
                type="button"
                :aria-pressed="nick === n.id"
                class="flex max-w-44 shrink-0 items-center gap-1.5 rounded-full border py-1 pr-3 pl-1 text-xs font-semibold transition"
                :class="
                  nick === n.id
                    ? 'border-(--chat-main)/50 bg-(--chat-main)/20 text-(--chat-tick)'
                    : 'border-white/10 text-slate-300 hover:bg-white/8'
                "
                @click="nick = n.id"
              >
                <AccountPicture :src="n.avatarUrl" :name="n.name" size="badge" />
                <span class="truncate">{{ n.name }}</span>
              </button>
            </div>
          </div>
          <label
            class="flex items-center gap-2 rounded-xl border border-white/10 bg-[#1d2935] px-3 py-2 focus-within:border-(--chat-main)"
          >
            <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
            <input
              ref="searchRef"
              v-model="search"
              type="search"
              placeholder="Tìm tên bạn bè, nhóm..."
              class="w-full min-w-0 bg-transparent text-base text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-sm"
            />
          </label>
          <div class="flex gap-1 rounded-xl bg-[#1d2935] p-1 text-xs font-semibold">
            <button
              v-for="k in KINDS"
              :key="k.id"
              type="button"
              :aria-pressed="kind === k.id"
              class="flex-1 rounded-lg py-1.5 transition"
              :class="
                kind === k.id ? 'bg-white/13 text-white' : 'text-[#93a3b4] hover:text-slate-200'
              "
              @click="kind = k.id"
            >
              {{ k.label }}
            </button>
          </div>
        </div>

        <div
          class="min-h-0 flex-1 overflow-y-auto p-2"
          style="padding-bottom: max(0.5rem, env(safe-area-inset-bottom))"
        >
          <p
            v-if="error"
            role="alert"
            class="m-2 rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200"
          >
            {{ error }}
            <button type="button" class="ml-1 font-semibold underline" @click="load()">
              Thử lại
            </button>
          </p>
          <p
            v-if="loading"
            class="flex items-center justify-center gap-2 py-10 text-xs text-[#93a3b4]"
          >
            <Loader2 class="h-4 w-4 animate-spin text-(--chat-tick)" /> Đang tải danh bạ...
          </p>
          <p
            v-else-if="!error && found.length === 0"
            class="py-10 text-center text-xs text-[#93a3b4]"
          >
            {{
              contacts.length ? 'Không tìm thấy ai khớp.' : 'Nick này chưa có bạn bè hay nhóm nào.'
            }}
          </p>
          <button
            v-for="c in found.slice(0, MAX_SHOWN)"
            :key="c.chat"
            type="button"
            :disabled="opening !== ''"
            class="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/8 disabled:opacity-60"
            @click="pick(c)"
          >
            <AccountPicture :src="c.avatar" :name="c.name" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-semibold text-slate-100">{{ c.name }}</span>
              <span
                v-if="c.chat.startsWith('g')"
                class="flex items-center gap-1 text-[11px] text-[#93a3b4]"
              >
                <Users class="h-3 w-3" /> Nhóm
              </span>
            </span>
            <Loader2 v-if="opening === c.chat" class="h-4 w-4 animate-spin text-(--chat-tick)" />
          </button>
          <p v-if="found.length > MAX_SHOWN" class="py-3 text-center text-[11px] text-[#7f8fa0]">
            Còn {{ found.length - MAX_SHOWN }} người, gõ tên để tìm.
          </p>
        </div>
      </div>
    </div>
  </Teleport>
</template>
