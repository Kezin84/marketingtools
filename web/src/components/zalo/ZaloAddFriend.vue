<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Check, Loader2, MessageCircle, Phone, UserPlus } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import { useToastStore } from '@/stores/toast';
import { useZaloChatStore } from '@/stores/zaloChat';
import { zaloFriendApi, type ZaloPerson } from '@/utils/zaloApi';
import {
  firstFriendMessage,
  friendError,
  MAX_FRIEND_MESSAGE,
  saveFriendMessage,
} from '@/utils/zaloFriend';

/** Tìm người qua số điện thoại rồi gửi lời mời kết bạn kèm lời nhắn. */
const props = defineProps<{ nick: string }>();

const RELATIONS: Record<ZaloPerson['relation'], string> = {
  self: 'Đây là chính nick này',
  friend: 'Đã là bạn bè',
  sent: 'Đã gửi lời mời, chờ người này đồng ý',
  incoming: 'Người này đã gửi lời mời kết bạn cho bạn',
  none: 'Chưa kết bạn',
};

const chatStore = useZaloChatStore();
const toast = useToastStore();
const router = useRouter();

const phone = ref('');
const message = ref('');
const person = ref<ZaloPerson | null>(null);
const busy = ref<'' | 'find' | 'add' | 'open'>('');
const error = ref('');

const canFind = computed(() => phone.value.replace(/\D/g, '').length >= 8 && !busy.value);

watch(
  () => props.nick,
  (id) => {
    message.value = firstFriendMessage(id);
  },
  { immediate: true }
);
// Đổi số hoặc đổi nick thì kết quả cũ không còn đúng
watch([() => props.nick, phone], () => {
  person.value = null;
  error.value = '';
});

async function run(kind: 'find' | 'add' | 'open', fn: () => Promise<void>): Promise<void> {
  if (busy.value) return;
  busy.value = kind;
  error.value = '';
  try {
    await fn();
  } catch (err) {
    error.value = friendError(err);
  } finally {
    busy.value = '';
  }
}

function find(): void {
  if (!canFind.value) return;
  person.value = null;
  void run('find', async () => {
    person.value = await zaloFriendApi.find(props.nick, phone.value);
  });
}

function add(): void {
  const p = person.value;
  if (!p) return;
  void run('add', async () => {
    const accepting = p.relation === 'incoming';
    const text = message.value.trim();
    const { relation } = accepting
      ? await zaloFriendApi.accept(props.nick, p.uid)
      : await zaloFriendApi.add(props.nick, p.uid, text);
    if (!accepting) saveFriendMessage(props.nick, text);
    person.value = { ...p, relation };
    toast.success(
      relation === 'friend' ? `Đã là bạn bè với ${p.name}` : `Đã gửi lời mời kết bạn tới ${p.name}`
    );
  });
}

function openChat(): void {
  const p = person.value;
  if (!p) return;
  void run('open', async () => {
    await chatStore.open(props.nick, `u${p.uid}`);
    await router.push('/zalo/chat');
  });
}

</script>

<template>
  <div class="space-y-3">
    <form class="flex gap-2" @submit.prevent="find">
      <label
        class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 focus-within:border-blue-500"
      >
        <Phone class="h-4 w-4 shrink-0 text-slate-500" />
        <input
          v-model="phone"
          type="tel"
          inputmode="tel"
          autocomplete="off"
          maxlength="24"
          :readonly="busy !== ''"
          aria-label="Số điện thoại"
          placeholder="Số điện thoại"
          class="w-full min-w-0 bg-transparent text-base text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm"
        />
      </label>
      <button
        type="submit"
        :disabled="!canFind"
        class="flex min-w-16 shrink-0 items-center justify-center rounded-xl bg-slate-800 px-4 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:opacity-40"
      >
        <Loader2 v-if="busy === 'find'" class="h-4 w-4 animate-spin" aria-label="Đang tìm" />
        <template v-else>Tìm</template>
      </button>
    </form>

    <p v-if="error" role="alert" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">
      {{ error }}
    </p>

    <template v-if="person">
      <div class="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
        <AccountPicture :src="person.avatar" :name="person.name" />
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-semibold text-slate-100">{{ person.name }}</p>
          <p
            class="flex items-center gap-1 text-xs"
            :class="
              ['friend', 'sent'].includes(person.relation)
                ? 'text-emerald-300'
                : 'text-slate-400'
            "
          >
            <Check
              v-if="['friend', 'sent'].includes(person.relation)"
              class="h-3.5 w-3.5 shrink-0"
            />
            {{ RELATIONS[person.relation] }}
          </p>
        </div>
      </div>

      <div v-if="person.relation === 'none'">
        <div class="mb-1.5 flex justify-between text-xs text-slate-400">
          <label for="zalo-friend-message">Lời nhắn kết bạn</label>
          <span>{{ message.length }}/{{ MAX_FRIEND_MESSAGE }}</span>
        </div>
        <textarea
          id="zalo-friend-message"
          data-spin="one"
          v-model="message"
          rows="3"
          :maxlength="MAX_FRIEND_MESSAGE"
          :readonly="busy !== ''"
          class="w-full resize-none rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm"
        />
      </div>

      <div v-if="person.relation !== 'self'" class="flex gap-2">
        <button
          type="button"
          :disabled="busy !== ''"
          class="flex flex-1 items-center justify-center gap-2 rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-60"
          @click="openChat"
        >
          <Loader2 v-if="busy === 'open'" class="h-4 w-4 animate-spin" />
          <MessageCircle v-else class="h-4 w-4" />
          Nhắn tin
        </button>
        <button
          v-if="person.relation === 'none' || person.relation === 'incoming'"
          type="button"
          :disabled="busy !== ''"
          class="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-60"
          @click="add"
        >
          <Loader2 v-if="busy === 'add'" class="h-4 w-4 animate-spin" />
          <UserPlus v-else class="h-4 w-4" />
          {{ person.relation === 'incoming' ? 'Đồng ý' : 'Gửi lời mời' }}
        </button>
      </div>
    </template>
  </div>
</template>
