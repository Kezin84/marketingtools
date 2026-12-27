<script setup lang="ts">
import { Loader2, PencilLine, Plus, Send, UsersRound, X } from 'lucide-vue-next';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ChatStage from '@/components/page/ChatStage.vue';
import PageHead from '@/components/page/PageHead.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import type { MoreItem } from '@/utils/moreMenu';

/** Soạn một đợt nhắn: nhìn như khung chat, ô soạn và nút gửi nằm ở chân. */
defineProps<{
  /** Gửi bằng nick nào */
  by: string;
  people: number;
  variants: string[];
  maxVariants: number;
  busy: boolean;
  /** Còn thiếu gì thì chưa gửi được */
  problem: string;
  hint: string;
  menu?: MoreItem[];
  /** Có nội dung để xem trước */
  filled: boolean;
}>();
const name = defineModel<string>('name', { required: true });
const at = defineModel<number>('at', { required: true });
const random = defineModel<boolean>('random', { required: true });
const panel = defineModel<boolean>('panel', { required: true });
defineEmits<{ back: []; add: []; remove: [i: number]; send: [] }>();
defineSlots<{
  people(): unknown;
  default(): unknown;
  tools(): unknown;
  editor(): unknown;
  options(): unknown;
}>();
</script>

<template>
  <PageHead back @back="$emit('back')">
    <template #lead>
      <span
        class="flex h-10 w-10 items-center justify-center rounded-full bg-(--chat-main) text-white max-sm:hidden"
        ><PencilLine class="h-5 w-5"
      /></span>
    </template>
    <template #title>
      <input
        v-model="name"
        maxlength="80"
        placeholder="Đặt tên đợt gửi"
        aria-label="Tên đợt gửi"
        class="-mx-2 w-full min-w-0 rounded-lg bg-transparent px-2 text-[15.5px] leading-snug font-bold text-white outline-none placeholder:text-slate-400 hover:bg-white/5 focus:bg-[#0e1621]"
      />
    </template>
    <template #sub
      ><p class="truncate text-xs text-[#93a3b4]">Gửi bằng {{ by }}</p></template
    >
    <button type="button" class="pbtn" :class="people ? '' : 'is-main'" @click="panel = true">
      <UsersRound class="h-4 w-4" />
      <span>{{ people ? `${people} người nhận` : 'Thêm người nhận' }}</span>
    </button>
    <MoreMenu v-if="menu?.length" :items="menu" label="Lấy nội dung có sẵn" />
  </PageHead>

  <div
    class="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-black/30 bg-[#17212b] px-4 py-2.5"
  >
    <span
      v-for="(label, i) in variants"
      :key="i"
      class="chip !gap-0 !px-0"
      :class="at === i ? 'is-on' : ''"
    >
      <button type="button" class="h-full cursor-pointer px-3" :aria-pressed="at === i" @click="at = i">
        {{ label }}
      </button>
      <button
        v-if="variants.length > 1 && at === i"
        type="button"
        class="-ml-1.5 h-full cursor-pointer pr-2.5 opacity-80 hover:opacity-100"
        :aria-label="`Xoá ${label}`"
        @click="$emit('remove', i)"
      >
        <X class="h-3.5 w-3.5" />
      </button>
    </span>
    <button v-if="variants.length < maxVariants" type="button" class="chip" @click="$emit('add')">
      <Plus class="h-3.5 w-3.5" /> Thêm mẫu
    </button>
    <button
      v-if="variants.length > 1"
      type="button"
      class="ml-auto cursor-pointer text-xs text-slate-400 underline decoration-dotted underline-offset-4 hover:text-white"
      title="Bấm để đổi cách chọn mẫu"
      @click="random = !random"
    >
      {{ random ? 'Mỗi khách nhận một mẫu ngẫu nhiên' : 'Các khách nhận lần lượt từng mẫu' }}
    </button>
  </div>

  <ChatStage :note="filled ? 'Khách sẽ thấy như thế này' : ''">
    <p v-if="!filled" class="m-auto max-w-xs text-center text-sm text-slate-400">
      Gõ lời nhắn ở ô bên dưới, tin khách nhận được sẽ hiện ở đây.
    </p>
    <slot v-else />
  </ChatStage>

  <footer
    class="shrink-0 space-y-2.5 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4"
  >
    <div class="no-scrollbar flex gap-1.5 overflow-x-auto"><slot name="tools" /></div>
    <slot name="editor" />
    <div class="flex items-center gap-1.5 max-lg:flex-wrap">
      <div class="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto max-lg:w-full">
        <slot name="options" />
      </div>
      <button
        type="button"
        class="pbtn is-main max-lg:mt-1 max-lg:w-full lg:ml-auto"
        :disabled="busy || Boolean(problem)"
        :title="problem || undefined"
        @click="$emit('send')"
      >
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        <Send v-else class="h-4 w-4" />
        {{ people ? `Gửi ${people} người` : 'Gửi' }}
      </button>
    </div>
    <p class="!mt-1.5 text-center text-xs text-slate-400 lg:text-right">{{ problem || hint }}</p>
  </footer>

  <SidePanel
    v-if="panel"
    title="Người nhận"
    :sub="people ? `${people} người` : 'Chưa có ai'"
    @close="panel = false"
  >
    <slot name="people" />
    <template #foot>
      <button type="button" class="pbtn is-main w-full" @click="panel = false">Xong</button>
    </template>
  </SidePanel>
</template>
