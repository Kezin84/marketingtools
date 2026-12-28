<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Loader2, Search, X } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import { useSocialStore } from '@/stores/social';
import { useChatPlatform } from '@/utils/chatPlatform';
import { socialHandle, SOCIALS, type SocialId, type SocialPerson } from '@/utils/socialApi';

/** Tìm một người theo tên người dùng hoặc số điện thoại để nhắn. */
const props = defineProps<{
  platform: SocialId;
  nicks: Array<{ id: string; name: string; avatarUrl: string }>;
  account: string;
}>();
const emit = defineEmits<{ close: [] }>();

const chatStore = useSocialStore(props.platform);
const info = SOCIALS[props.platform];
const platform = useChatPlatform(props.platform);
const nick = ref(props.account);
const search = ref('');
const searchRef = ref<HTMLInputElement | null>(null);
const people = ref<SocialPerson[]>([]);
/** Chữ của lần tìm vừa xong */
const searched = ref('');
const loading = ref(false);
const opening = ref('');
const error = ref('');

let run = 0;
watch(nick, () => {
  run++;
  people.value = [];
  searched.value = '';
  error.value = '';
  loading.value = false;
});

async function find(): Promise<void> {
  const query = search.value.trim();
  if (!query) return;
  const at = ++run;
  loading.value = true;
  error.value = '';
  people.value = [];
  try {
    const list = await chatStore.find(nick.value, query);
    if (at !== run) return;
    people.value = list;
    searched.value = query;
  } catch (err) {
    if (at === run) error.value = (err as Error).message;
  } finally {
    if (at === run) loading.value = false;
  }
}

async function pick(person: SocialPerson): Promise<void> {
  if (opening.value) return;
  opening.value = person.id;
  error.value = '';
  try {
    await chatStore.openPerson(nick.value, person);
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
          <form class="flex gap-2" @submit.prevent="find">
            <label
              class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-white/10 bg-[#1d2935] px-3 py-2 focus-within:border-(--chat-main)"
            >
              <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
              <input
                ref="searchRef"
                v-model="search"
                type="search"
                autocapitalize="off"
                :placeholder="info.findHint"
                aria-label="Người cần tìm"
                class="w-full min-w-0 bg-transparent text-base text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-sm"
              />
            </label>
            <button
              type="submit"
              :disabled="loading || !search.trim()"
              class="shrink-0 cursor-pointer rounded-xl bg-(--chat-main) px-4 text-sm font-semibold text-white transition hover:brightness-110 disabled:cursor-default disabled:opacity-50"
            >
              Tìm
            </button>
          </form>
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
          </p>
          <p
            v-if="loading"
            class="flex items-center justify-center gap-2 py-10 text-xs text-[#93a3b4]"
          >
            <Loader2 class="h-4 w-4 animate-spin text-(--chat-tick)" /> Đang tìm trên {{ info.name }}...
          </p>
          <p
            v-else-if="!error && people.length === 0"
            class="px-6 py-10 text-center text-xs text-[#93a3b4]"
          >
            {{
              searched
                ? `Không tìm thấy "${searched}".`
                : info.linked
                  ? 'Gõ số điện thoại hoặc tên trong danh bạ rồi bấm Tìm.'
                  : `Gõ tên người dùng ${info.name} rồi bấm Tìm.`
            }}
          </p>
          <button
            v-for="c in people"
            :key="c.id"
            type="button"
            :disabled="opening !== ''"
            class="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/8 disabled:opacity-60"
            @click="pick(c)"
          >
            <AccountPicture :src="platform.mediaUrl(nick, c.avatar)" :name="c.name || c.username" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-semibold text-slate-100">{{
                c.name || c.username
              }}</span>
              <span
                v-if="c.username && c.username !== c.name"
                class="block truncate text-[11px] text-[#93a3b4]"
                >{{ socialHandle(props.platform, c.username) }}</span
              >
            </span>
            <Loader2 v-if="opening === c.id" class="h-4 w-4 animate-spin text-(--chat-tick)" />
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
