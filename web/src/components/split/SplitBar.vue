<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { Columns3, Pencil, Plus, Trash2 } from 'lucide-vue-next';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import NewsBell from '@/components/layout/NewsBell.vue';
import { useConfirmStore } from '@/stores/confirm';
import { MAX_BOARDS, SPLIT_SIZES, useSplitStore } from '@/stores/split';
import type { MoreItem } from '@/utils/moreMenu';
import { useSplitChats } from '@/utils/splitChats';

/** Hàng trên cùng: các màn, và số ô của màn đang xem. */
const split = useSplitStore();
const confirm = useConfirmStore();
const { unreadOf } = useSplitChats();

const boards = computed(() =>
  split.boards.map((b) => ({ ...b, unread: unreadOf(b.panes.slice(0, b.size)) }))
);
/** Vị trí các vạch chia trong hình nhỏ 18x14 */
const sizes = Object.entries(SPLIT_SIZES).map(([n, { cols, rows }]) => ({
  n: Number(n),
  lines: [
    ...Array.from({ length: cols - 1 }, (_, i) => `M${1 + (16 * (i + 1)) / cols} 1v12`),
    ...Array.from({ length: rows - 1 }, (_, i) => `M1 ${1 + (12 * (i + 1)) / rows}h16`),
  ].join(''),
}));

const editing = ref('');
const name = ref('');
const input = ref<HTMLInputElement[]>([]);
async function startRename(): Promise<void> {
  name.value = split.board.name;
  editing.value = split.board.id;
  await nextTick();
  input.value[0]?.select();
}
function saveRename(): void {
  if (editing.value) split.rename(editing.value, name.value);
  editing.value = '';
}
async function remove(): Promise<void> {
  const { id, name: title } = split.board;
  const ok = await confirm.ask({
    title: `Xoá ${title}?`,
    message: 'Chỉ bỏ cách xếp ô của màn này. Tin nhắn và khách không mất gì.',
    confirmText: 'Xoá màn',
    variant: 'danger',
  });
  if (ok) split.removeBoard(id);
}
const menu = computed<MoreItem[]>(() => [
  { label: 'Đổi tên màn này', icon: Pencil, run: () => void startRename() },
  { label: 'Chia đều các cột', icon: Columns3, run: () => split.setWidths(null) },
  {
    label: 'Xoá màn này',
    icon: Trash2,
    disabled: split.boards.length < 2,
    run: () => void remove(),
  },
]);
</script>

<template>
  <header
    class="flex h-12 shrink-0 items-center gap-1 border-b border-black/30 bg-[#17212b] pr-2 pl-2"
  >
    <div
      class="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto"
      role="group"
      aria-label="Các màn"
    >
      <template v-for="b in boards" :key="b.id">
        <input
          v-if="editing === b.id"
          ref="input"
          v-model="name"
          maxlength="40"
          aria-label="Tên màn"
          class="h-[30px] w-32 rounded-full bg-[#0e1621] px-3 text-[13px] text-white ring-1 ring-(--chat-accent) outline-none"
          @keydown.enter.prevent="saveRename"
          @keydown.esc.stop="editing = ''"
          @blur="saveRename"
        />
        <button
          v-else
          type="button"
          class="chip"
          :class="b.id === split.board.id ? 'is-on' : ''"
          :aria-pressed="b.id === split.board.id"
          :title="b.id === split.board.id ? 'Bấm đúp để đổi tên' : `Chuyển sang ${b.name}`"
          @click="split.show(b.id)"
          @dblclick="startRename"
        >
          <span class="max-w-40 truncate">{{ b.name }}</span>
          <span v-if="b.unread && b.id !== split.board.id" class="count">{{
            b.unread > 99 ? '99+' : b.unread
          }}</span>
        </button>
      </template>
    </div>
    <button
      v-if="split.boards.length < MAX_BOARDS"
      type="button"
      class="icon-btn"
      title="Thêm màn mới"
      aria-label="Thêm màn mới"
      @click="split.addBoard()"
    >
      <Plus class="h-4.5 w-4.5" />
    </button>
    <MoreMenu :items="menu" label="Tuỳ chọn màn này" />

    <div class="ml-auto flex shrink-0 items-center gap-0.5" role="group" aria-label="Số ô">
      <button
        v-for="s in sizes"
        :key="s.n"
        type="button"
        class="flex h-8 cursor-pointer items-center gap-1 rounded-lg px-1.5 text-[13px] font-semibold tabular-nums transition"
        :class="
          split.board.size === s.n
            ? 'bg-(--chat-accent) text-white'
            : 'text-[#a5b3c2] hover:bg-white/7 hover:text-white'
        "
        :title="`Chia ${s.n} ô`"
        :aria-label="`Chia ${s.n} ô`"
        :aria-pressed="split.board.size === s.n"
        @click="split.setSize(s.n)"
      >
        <svg
          viewBox="0 0 18 14"
          class="h-3.5 w-[18px]"
          fill="none"
          stroke="currentColor"
          aria-hidden="true"
        >
          <rect x="1" y="1" width="16" height="12" rx="2" stroke-width="1.4" />
          <path :d="s.lines" stroke-width="1.1" />
        </svg>
        {{ s.n }}
      </button>
    </div>
    <NewsBell class="ml-1" />
  </header>
</template>
