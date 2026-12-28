<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Check, Loader2, MessageCircle, UserPlus } from 'lucide-vue-next';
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
  incoming: 'Người này đã gửi lời mời cho anh',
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

const settled = computed(() => ['friend', 'sent'].includes(person.value?.relation || ''));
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
  <div class="space-y-3.5">
    <form class="flex gap-2" @submit.prevent="find">
      <input
        v-model="phone"
        type="tel"
        inputmode="tel"
        autocomplete="off"
        maxlength="24"
        :readonly="busy !== ''"
        aria-label="Số điện thoại"
        placeholder="Số điện thoại"
        class="field flex-1"
      />
      <button
        type="submit"
        :disabled="!canFind"
        class="pbtn min-w-20"
        :class="person ? '' : 'is-main'"
      >
        <Loader2 v-if="busy === 'find'" class="h-4 w-4 animate-spin" aria-label="Đang tìm" />
        <template v-else>Tìm</template>
      </button>
    </form>

    <p v-if="error" role="alert" class="rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[#ffb4a8]">
      {{ error }}
    </p>

    <template v-if="person">
      <div class="flex items-center gap-3 rounded-xl bg-white/4 p-3">
        <AccountPicture :src="person.avatar" :name="person.name" />
        <div class="min-w-0 flex-1">
          <p class="truncate font-semibold text-white">{{ person.name }}</p>
          <p
            class="flex items-center gap-1 text-[13px]"
            :class="settled ? 'text-[#7ee0a0]' : 'text-[#93a3b4]'"
          >
            <Check v-if="settled" class="h-3.5 w-3.5 shrink-0" />
            {{ RELATIONS[person.relation] }}
          </p>
        </div>
      </div>

      <label v-if="person.relation === 'none'" class="block text-[13px] text-[#93a3b4]">
        <span class="flex justify-between">
          Lời nhắn
          <span class="tabular-nums">{{ message.length }}/{{ MAX_FRIEND_MESSAGE }}</span>
        </span>
        <textarea
          v-model="message"
          data-spin="one"
          rows="3"
          :maxlength="MAX_FRIEND_MESSAGE"
          :readonly="busy !== ''"
          class="field mt-1.5 resize-none"
        />
      </label>

      <div v-if="person.relation !== 'self'" class="flex gap-2 [&>*]:flex-1">
        <button type="button" :disabled="busy !== ''" class="pbtn" @click="openChat">
          <Loader2 v-if="busy === 'open'" class="h-4 w-4 animate-spin" />
          <MessageCircle v-else class="h-4 w-4" /> Nhắn tin
        </button>
        <button
          v-if="person.relation === 'none' || person.relation === 'incoming'"
          type="button"
          :disabled="busy !== ''"
          class="pbtn is-main"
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
