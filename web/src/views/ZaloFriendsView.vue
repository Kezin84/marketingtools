<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Loader2 } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import ZaloAddFriend from '@/components/zalo/ZaloAddFriend.vue';
import ZaloFriendBatch from '@/components/zalo/ZaloFriendBatch.vue';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';

/** Kết bạn Zalo bằng số điện thoại: từng số một, hoặc cả danh sách gửi cách quãng. */
const NICK_KEY = 'telehub_zalo_friend_nick';

const zalo = useZaloStore();
const chat = useZaloChatStore();

const nicks = computed(() =>
  zalo.accounts.map((a) => ({
    id: a.id,
    name: chat.nickName(a.id),
    avatarUrl: a.avatarUrl,
    ready: chat.states[a.id]?.phase === 'connected',
  }))
);
const picked = ref(localStorage.getItem(NICK_KEY) || '');
const nick = computed(
  () =>
    nicks.value.find((n) => n.id === picked.value) ||
    nicks.value.find((n) => n.ready) ||
    nicks.value[0]
);
/** Danh sách đang dán dở của từng nick */
const lists = ref<Record<string, string>>({});

function pick(id: string): void {
  picked.value = id;
  localStorage.setItem(NICK_KEY, id);
}
onMounted(() => {
  if (zalo.loadState === 'idle') void zalo.load();
});

const card = 'rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:p-5';
</script>

<template>
  <div class="h-full overflow-y-auto bg-slate-950 p-4 text-sm text-slate-200 lg:p-6">
    <div class="mx-auto max-w-5xl space-y-5">
      <header>
        <h1 class="text-lg font-bold text-white">Kết bạn Zalo</h1>
        <p class="mt-1 text-slate-400">Gửi lời mời kết bạn bằng số điện thoại, kèm lời nhắn.</p>
      </header>

      <div v-if="!nick" :class="[card, 'py-10 text-center text-slate-400']">
        <p v-if="zalo.loadState === 'idle' || zalo.loadState === 'loading'">
          <Loader2 class="mx-auto h-5 w-5 animate-spin text-sky-400" />
        </p>
        <template v-else-if="zalo.loadState === 'ready'">
          <p>Chưa có nick Zalo nào.</p>
          <RouterLink
            to="/zalo"
            class="mt-3 inline-block rounded-xl bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-500"
            >Thêm nick Zalo</RouterLink
          >
        </template>
        <template v-else>
          <p>{{ zalo.loadError }}</p>
          <button
            type="button"
            class="mt-3 rounded-xl border border-slate-700 px-4 py-2 font-semibold hover:bg-slate-800"
            @click="zalo.load()"
          >
            Thử lại
          </button>
        </template>
      </div>

      <template v-else>
        <div role="group" aria-label="Kết bạn bằng nick" class="flex flex-wrap gap-2">
          <button
            v-for="n in nicks"
            :key="n.id"
            type="button"
            :aria-pressed="nick.id === n.id"
            class="flex max-w-60 cursor-pointer items-center gap-2.5 rounded-xl border py-1.5 pr-3.5 pl-2 text-left transition"
            :class="
              nick.id === n.id
                ? 'border-sky-500/60 bg-sky-500/15'
                : 'border-slate-800 bg-slate-900/70 hover:bg-slate-800'
            "
            @click="pick(n.id)"
          >
            <AccountPicture :src="n.avatarUrl" :name="n.name" size="sm" />
            <span class="min-w-0">
              <span class="block truncate text-xs font-semibold text-white">{{ n.name }}</span>
              <span class="block text-[11px]" :class="n.ready ? 'text-emerald-300' : 'text-amber-300'">
                {{ n.ready ? 'Đang kết nối' : 'Mất kết nối' }}
              </span>
            </span>
          </button>
        </div>

        <div class="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
          <section :class="card">
            <h2 class="mb-3 text-sm font-bold text-white">Một số</h2>
            <ZaloAddFriend :key="nick.id" :nick="nick.id" />
          </section>
          <section :class="card">
            <h2 class="text-sm font-bold text-white">Nhiều số</h2>
            <p class="mt-1 mb-3 text-xs text-slate-400">
              Điện thoại gửi lần lượt từng số, tắt web vẫn chạy.
            </p>
            <ZaloFriendBatch
              :key="nick.id"
              :model-value="lists[nick.id] || ''"
              :nick="nick.id"
              @update:model-value="lists[nick.id] = $event"
            />
          </section>
        </div>
      </template>
    </div>
  </div>
</template>
