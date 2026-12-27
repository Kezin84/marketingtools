<script setup lang="ts">
import { onMounted } from 'vue';
import { KeyRound, Loader2 } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerPin from '@/components/facebook/MessengerPin.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useAuthStore } from '@/stores/auth';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { facebookPersonalAvatarUrl } from '@/utils/facebookApi';
import { PHASE_LABEL } from '@/utils/messengerApi';
import { useMessengerSwitch } from '@/utils/messengerSwitch';

/** Chọn nick Facebook cá nhân nào nhận tin nhắn. */
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const authStore = useAuthStore();
const { enable, disable } = useMessengerSwitch();
onMounted(() => void personal.load(personal.loadState === 'ready'));

const stateOf = (id: string) => messenger.states[id];
const broken = (id: string): boolean => ['logged_out', 'error'].includes(stateOf(id)?.phase);
</script>

<template>
  <p v-if="!personal.accounts.length" class="py-4 text-[#93a3b4]">
    Chưa có nick nào.
    <RouterLink to="/facebook/personal" class="font-semibold text-(--chat-tick) hover:underline">
      Thêm nick cá nhân
    </RouterLink>
    trước đã.
  </p>
  <ul v-else class="divide-y divide-black/25">
    <li v-for="a in personal.accounts" :key="a.id" class="py-3 first:pt-0">
      <div class="flex items-center gap-3">
        <FacebookAvatar
          :src="a.hasAvatar ? facebookPersonalAvatarUrl(a.id, authStore.idToken || '') : ''"
          :name="a.name"
        />
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-semibold text-white">{{ messenger.nickName(a.id) }}</p>
          <p class="text-[13px]" :class="broken(a.id) ? 'text-[#ffb4a8]' : 'text-[#93a3b4]'">
            {{ stateOf(a.id) ? PHASE_LABEL[stateOf(a.id).phase] : 'Chưa bật tin nhắn' }}
          </p>
        </div>
        <Loader2 v-if="messenger.busy[a.id]" class="h-5 w-5 animate-spin" />
        <template v-else>
          <button v-if="broken(a.id)" type="button" class="pbtn is-main" @click="enable(a.id)">
            Nối lại
          </button>
          <SwitchToggle
            :model-value="Boolean(stateOf(a.id))"
            :label="`Nhận tin nhắn của ${messenger.nickName(a.id)}`"
            @update:model-value="$event ? enable(a.id) : disable(a.id)"
          />
        </template>
      </div>
      <p
        v-if="stateOf(a.id)?.error"
        class="mt-2.5 rounded-xl bg-[#a03434]/30 px-3 py-2 text-[13px] break-words text-[#ffb4a8]"
      >
        {{ stateOf(a.id).error }}
      </p>
      <template v-if="stateOf(a.id) && !stateOf(a.id).history">
        <MessengerPin v-if="messenger.pinFor === a.id" :id="a.id" />
        <button
          v-else
          type="button"
          class="mt-2.5 inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-semibold text-(--chat-tick) hover:underline"
          @click="messenger.pinFor = a.id"
        >
          <KeyRound class="h-4 w-4" /> Nhập mã PIN để đọc tin mã hoá cũ
        </button>
      </template>
    </li>
  </ul>
</template>
