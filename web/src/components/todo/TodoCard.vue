<script setup lang="ts">
import { computed } from 'vue';
import { Check, Flag, Layers, Repeat } from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import TodoKindTag from '@/components/todo/TodoKindTag.vue';
import { useTodosStore, type TodoItem } from '@/stores/todos';
import { CRM_PLATFORM_NAMES, platformTabOf } from '@/utils/crmTarget';
import { isTodoLate, todoTime } from '@/utils/todoLook';

const props = defineProps<{ item: TodoItem }>();
const store = useTodosStore();

const done = computed(() => props.item.column === 'done');
const late = computed(() => isTodoLate(props.item, store.now));
const when = computed(() => todoTime(done.value ? props.item.doneAt : props.item.dueAt, store.now));
const steps = computed(() => props.item.todo?.steps || []);
const ticked = computed(() => steps.value.filter((s) => s.done).length);
/** Hẹn nhắc và đơn đã có tên khách ở tiêu đề */
const where = computed(() => {
  const { kind, whoName, nick, platform } = props.item;
  const place = nick || (platform ? `Mọi nick ${CRM_PLATFORM_NAMES[platform]}` : 'Chung');
  return kind === 'viec' && whoName ? `${whoName}, ${place}` : place;
});
</script>

<template>
  <article
    class="group relative rounded-2xl bg-[#17212b] p-3.5 transition lg:hover:bg-[#1c2834]"
    :class="store.moving === item.key ? 'opacity-50' : ''"
  >
    <button
      type="button"
      class="flex w-full cursor-pointer flex-col gap-2 text-left after:absolute after:inset-0 after:rounded-2xl"
      @click="store.open(item.key)"
    >
      <span class="flex w-full items-center gap-2">
        <TodoKindTag :kind="item.kind" />
        <span
          v-if="item.todo?.urgent && !done"
          class="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-bold text-[#ff9d8f]"
        >
          <Flag class="h-3.5 w-3.5" /> Gấp
        </span>
        <span
          class="ml-auto min-w-0 truncate text-[13px] font-semibold tabular-nums"
          :class="late ? 'text-[#ff9d8f]' : done ? 'text-[#93a3b4]' : 'text-[#c3cfda]'"
          :title="late ? 'Đã quá giờ hẹn' : undefined"
          >{{ when }}</span
        >
      </span>
      <span
        class="line-clamp-3 text-[15px] leading-[21px] font-semibold break-words"
        :class="done ? 'text-[#93a3b4] line-through' : 'text-white'"
        >{{ item.title }}</span
      >
      <span v-if="steps.length && !done" class="flex w-full items-center gap-2.5">
        <span class="h-1 flex-1 overflow-hidden rounded-full bg-white/14">
          <span
            class="block h-full rounded-full bg-(--chat-tick)"
            :style="{ width: `${(ticked / steps.length) * 100}%` }"
          />
        </span>
        <span class="shrink-0 text-[13px] text-[#93a3b4] tabular-nums"
          >{{ ticked }}/{{ steps.length }} bước</span
        >
      </span>
      <span class="flex w-full items-center gap-1.5 pr-9 text-[13px] text-[#93a3b4]">
        <PlatformIcon
          v-if="item.platform"
          :name="platformTabOf(item.platform)"
          class="h-4 w-4 shrink-0"
        />
        <Layers v-else class="h-4 w-4 shrink-0" />
        <span class="truncate">{{ where }}</span>
        <span v-if="item.todo?.repeat" class="ml-1.5 inline-flex shrink-0 items-center gap-1">
          <Repeat class="h-3.5 w-3.5" />
          {{ item.todo.repeat === 'daily' ? 'Hằng ngày' : 'Hằng tuần' }}
        </span>
      </span>
    </button>
    <button
      v-if="!done"
      type="button"
      class="absolute right-2.5 bottom-2 z-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white/7 text-[#93a3b4] transition hover:bg-[#1f7a45] hover:text-white focus-visible:opacity-100 lg:opacity-0 lg:group-hover:opacity-100"
      title="Đánh dấu xong"
      :aria-label="`Đánh dấu xong: ${item.title}`"
      @click="store.move(item, 'done')"
    >
      <Check class="h-4.5 w-4.5" />
    </button>
  </article>
</template>
