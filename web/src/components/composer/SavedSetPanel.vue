<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2, Trash2 } from 'lucide-vue-next';
import SidePanel from '@/components/page/SidePanel.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useSchedulesStore } from '@/stores/schedules';
import type { AccountDoc, PostingScriptDoc } from '@/types';
import { describePostingScriptSchedule } from '@/utils/composerDraft';

/** Bộ đã lưu: nhóm hay đăng, giờ hẹn và bài, bấm một cái là điền lại hết */
const props = defineProps<{
  nick: AccountDoc | null;
  activeId: string | null;
  busy: boolean;
  /** Đang chọn mấy nhóm, của mấy nick */
  groups: number;
  nicks: number;
}>();
const emit = defineEmits<{
  close: [];
  save: [name: string, forNick: boolean];
  update: [];
  apply: [set: PostingScriptDoc, keepPosts: boolean];
  remove: [set: PostingScriptDoc];
}>();
const accounts = useAccountsStore();
const store = useSchedulesStore();
const all = ref(false);
const forNick = ref(props.nicks <= 1 && Boolean(props.nick));
const name = ref(
  [forNick.value && props.nick?.nick, props.groups ? `${props.groups} nhóm` : 'Bộ đăng bài']
    .filter(Boolean)
    .join(' - ')
);
const active = computed(() => store.postingScripts.find((s) => s.id === props.activeId));
const shown = computed(() =>
  all.value || !props.nick
    ? store.postingScripts
    : store.postingScripts.filter(
        (s) =>
          s.accountId === props.nick?.id ||
          (!s.accountId && s.targets.some((t) => t.accountId === props.nick?.id))
      )
);
function subOf(s: PostingScriptDoc): string {
  const posts = s.sharedData?.posts?.length || 0;
  return [
    s.accountId ? accounts.getAccountById(s.accountId)?.nick || s.accountId : 'Nhiều nick',
    `${s.targets?.length || 0} nhóm`,
    s.contentScope === 'per_account' ? 'mỗi nick một bài' : posts > 1 ? `${posts} bài` : '',
    describePostingScriptSchedule(s),
  ]
    .filter(Boolean)
    .join(' · ');
}
</script>

<template>
  <SidePanel title="Bộ đã lưu" sub="Nhóm hay đăng, giờ hẹn và bài" @close="emit('close')">
    <div class="space-y-3">
      <div v-if="nick" class="flex gap-1.5">
        <button type="button" class="chip" :class="all ? '' : 'is-on'" @click="all = false">
          <span class="max-w-52 truncate">Của {{ nick.nick }}</span>
        </button>
        <button type="button" class="chip" :class="all ? 'is-on' : ''" @click="all = true">
          Tất cả {{ store.postingScripts.length || '' }}
        </button>
      </div>
      <article
        v-for="s in shown"
        :key="s.id"
        class="rounded-xl bg-white/5 p-3.5"
        :class="s.id === activeId ? 'ring-1 ring-(--chat-tick)' : ''"
      >
        <h4 class="truncate font-semibold text-white">{{ s.name }}</h4>
        <p class="mt-0.5 text-[13px] text-slate-400">{{ subOf(s) }}</p>
        <div class="mt-3 flex items-center gap-2">
          <button type="button" class="pbtn is-main" @click="emit('apply', s, false)">
            Dùng cả bộ
          </button>
          <button
            type="button"
            class="pbtn"
            title="Giữ nguyên bài đang soạn"
            @click="emit('apply', s, true)"
          >
            Chỉ lấy nhóm và giờ
          </button>
          <button
            type="button"
            class="icon-btn ml-auto"
            :aria-label="`Xoá bộ ${s.name}`"
            title="Xoá"
            @click="emit('remove', s)"
          >
            <Trash2 class="h-4 w-4" />
          </button>
        </div>
      </article>
      <p v-if="!shown.length" class="px-4 py-8 text-center text-[13px] text-slate-400">
        Chưa có bộ nào. Chọn nhóm, đặt giờ xong thì lưu lại ở bên dưới, lần sau bấm một cái là đủ.
      </p>
    </div>
    <template #foot>
      <div class="space-y-2.5">
        <button
          v-if="active"
          type="button"
          class="pbtn w-full"
          :disabled="busy"
          @click="emit('update')"
        >
          <span class="truncate">Lưu thay đổi vào "{{ active.name }}"</span>
        </button>
        <p class="text-sm font-semibold text-white">Lưu nhóm, giờ và bài đang có thành bộ mới</p>
        <input
          v-model="name"
          type="text"
          class="field"
          placeholder="Đặt tên dễ nhớ"
          aria-label="Tên bộ"
          @keydown.enter.prevent="emit('save', name, forNick)"
        />
        <div class="flex items-center gap-3">
          <template v-if="nick">
            <SwitchToggle v-model="forNick" small :label="`Chỉ của ${nick.nick}`" />
            <span class="min-w-0 flex-1 truncate text-[13px]">Chỉ của {{ nick.nick }}</span>
          </template>
          <button
            type="button"
            class="pbtn is-main ml-auto"
            :disabled="busy"
            @click="emit('save', name, forNick)"
          >
            <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Lưu
          </button>
        </div>
      </div>
    </template>
  </SidePanel>
</template>
