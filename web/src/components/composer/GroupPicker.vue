<script setup lang="ts">
import { computed } from 'vue';
import TargetList from '@/components/composer/TargetList.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useComposerStore } from '@/stores/composer';

/** Bảng chọn nhóm: chọn nick ở hàng trên rồi bấm các nhóm muốn đăng bằng nick đó. */
const nick = defineModel<string>({ required: true });
const emit = defineEmits<{ close: []; save: [] }>();
const accounts = useAccountsStore();
const store = useComposerStore();
const ALL = '__selected__';
const total = computed(() => store.targets.length);
</script>

<template>
  <SidePanel
    title="Chọn nhóm"
    :sub="total ? `Đã chọn ${total} nhóm, ${store.nicks.length} nick` : 'Chưa chọn nhóm nào'"
    wide
    @close="emit('close')"
  >
    <div class="-m-4 flex h-[calc(100%+2rem)] flex-col">
      <div class="no-scrollbar flex shrink-0 gap-1.5 overflow-x-auto px-3 pt-3">
        <button type="button" class="chip" :class="nick === ALL ? 'is-on' : ''" @click="nick = ALL">
          Đã chọn <span class="tabular-nums opacity-80">{{ total }}</span>
        </button>
        <button
          v-for="a in accounts.orderedAccounts"
          :key="a.id"
          type="button"
          class="chip"
          :class="nick === a.id ? 'is-on' : ''"
          @click="nick = a.id"
        >
          <span class="max-w-40 truncate">{{ a.nick }}</span>
          <span v-if="store.countOf(a.id)" class="tabular-nums opacity-80">{{
            store.countOf(a.id)
          }}</span>
        </button>
      </div>
      <TargetList
        class="min-h-0 flex-1 !border-r-0"
        :selected-account-id="nick"
        :targets="store.targets"
        @toggle-target="store.toggle"
        @add-targets="store.add"
        @remove-target="store.drop([$event])"
        @clear-account-targets="store.clearNick"
        @clear-all-targets="store.targets = []"
      />
    </div>
    <template #foot>
      <div class="flex gap-2">
        <button
          type="button"
          class="pbtn !min-h-11"
          :disabled="!total"
          title="Lần sau bấm một cái là đủ nhóm"
          @click="emit('save')"
        >
          Lưu thành bộ
        </button>
        <button type="button" class="pbtn is-main !min-h-11 flex-1" @click="emit('close')">
          {{ total ? `Xong, ${total} nhóm` : 'Xong' }}
        </button>
      </div>
    </template>
  </SidePanel>
</template>
