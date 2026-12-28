<script setup lang="ts">
import { useRouter } from 'vue-router';
import TodoEditor from '@/components/todo/TodoEditor.vue';
import TodoLinked from '@/components/todo/TodoLinked.vue';
import { useTodosStore, type TodoWho } from '@/stores/todos';
import { openCrmChat } from '@/utils/crmTarget';

/** Bảng chi tiết của một thẻ, hoặc bảng thêm việc mới. Mở được từ trang bất kỳ. */
const store = useTodosStore();
const router = useRouter();
function chat(who: TodoWho): void {
  store.close();
  openCrmChat(router, who);
}
</script>

<template>
  <div class="fixed inset-0 z-40 text-slate-200">
    <TodoEditor v-if="store.draft" :preset="store.draft" @chat="chat" />
    <TodoEditor
      v-else-if="store.opened?.todo"
      :key="store.openKey"
      :todo="store.opened.todo"
      @chat="chat"
    />
    <TodoLinked v-else-if="store.opened" :key="store.openKey" :item="store.opened" @chat="chat" />
  </div>
</template>
