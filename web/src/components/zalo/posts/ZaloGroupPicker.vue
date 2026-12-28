<script setup lang="ts">
import { computed } from 'vue';
import { RefreshCw, Search, X } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import ListRow from '@/components/page/ListRow.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import ZaloGroupRows from '@/components/zalo/ZaloGroupRows.vue';
import { useZaloChatStore } from '@/stores/zaloChat';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import type { PickRow } from '@/utils/nickPicker';
import type { ZaloPostGroup } from '@/utils/zaloApi';
import { useZaloGroupPick } from '@/utils/zaloGroupPick';

/** Bảng chọn nhóm Zalo: chọn nick ở hàng trên rồi bấm các nhóm muốn đăng bằng nick đó. */
defineProps<{ nicks: PickRow[] }>();
const nick = defineModel<string>({ required: true });
const emit = defineEmits<{ close: []; save: [] }>();
const store = useZaloPostsStore();
const chat = useZaloChatStore();
const ALL = '__selected__';

const targets = computed({
  get: () => store.draft.targets,
  set: (v: ZaloPostGroup[]) => (store.draft.targets = v),
});
const groups = useZaloGroupPick(() => (nick.value === ALL ? '' : nick.value), targets);
const { search, adminOnly, shown, allOn, source } = groups;
const countOf = (id: string): number => targets.value.filter((t) => t.account === id).length;
const used = computed(() => new Set(targets.value.map((t) => t.account)).size);
const pictureOf = (t: ZaloPostGroup): string =>
  store.groups[t.account]?.list.find((g) => g.chat === t.chat)?.avatar || '';
function drop(t: ZaloPostGroup): void {
  targets.value = targets.value.filter((x) => x.account !== t.account || x.chat !== t.chat);
}
</script>

<template>
  <SidePanel
    title="Chọn nhóm"
    :sub="targets.length ? `Đã chọn ${targets.length} nhóm, ${used} nick` : 'Chưa chọn nhóm nào'"
    wide
    @close="emit('close')"
  >
    <template #actions>
      <button
        v-if="nick !== ALL"
        type="button"
        class="icon-btn"
        title="Tải lại"
        aria-label="Tải lại danh sách nhóm"
        :disabled="source?.loading"
        @click="groups.reload"
      >
        <RefreshCw class="h-4.5 w-4.5" :class="source?.loading ? 'animate-spin' : ''" />
      </button>
    </template>
    <div class="-m-4 flex h-[calc(100%+2rem)] flex-col">
      <div class="no-scrollbar flex shrink-0 gap-1.5 overflow-x-auto px-3 pt-3 pb-2.5">
        <button type="button" class="chip" :class="nick === ALL ? 'is-on' : ''" @click="nick = ALL">
          Đã chọn <span class="tabular-nums opacity-80">{{ targets.length }}</span>
        </button>
        <button
          v-for="a in nicks"
          :key="a.id"
          type="button"
          class="chip"
          :class="nick === a.id ? 'is-on' : ''"
          @click="nick = a.id"
        >
          <span class="max-w-40 truncate">{{ a.name }}</span>
          <span v-if="countOf(a.id)" class="tabular-nums opacity-80">{{ countOf(a.id) }}</span>
        </button>
      </div>
      <template v-if="nick !== ALL">
        <label
          class="mx-3 flex h-[42px] shrink-0 items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
        >
          <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
          <input
            v-model="search"
            type="search"
            placeholder="Tìm nhóm"
            aria-label="Tìm nhóm"
            class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-sm"
          />
        </label>
        <div class="flex shrink-0 flex-wrap gap-1.5 px-3 py-2.5">
          <button type="button" class="chip" :disabled="!shown.length" @click="groups.toggleAll">
            {{
              allOn ? 'Bỏ chọn hết' : shown.length ? `Chọn hết ${shown.length} nhóm` : 'Chọn hết'
            }}
          </button>
          <button
            type="button"
            class="chip"
            :class="adminOnly ? 'is-on' : ''"
            :aria-pressed="adminOnly"
            @click="adminOnly = !adminOnly"
          >
            Mình quản lý
          </button>
        </div>
      </template>
      <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <ZaloGroupRows v-if="nick !== ALL" :pick="groups" />
        <template v-else>
          <p v-if="!targets.length" class="px-4 py-10 text-center text-[13px] text-[#93a3b4]">
            Bấm vào một nick rồi chọn nhóm muốn đăng.
          </p>
          <ListRow
            v-for="t in targets"
            :key="`${t.account}|${t.chat}`"
            still
            :title="t.name"
            :sub="chat.nickName(t.account)"
          >
            <template #lead
              ><AccountPicture :src="pictureOf(t)" :name="t.name" size="rail"
            /></template>
            <template #end>
              <button
                type="button"
                class="icon-btn"
                title="Bỏ chọn"
                :aria-label="`Bỏ chọn ${t.name}`"
                @click="drop(t)"
              >
                <X class="h-4 w-4" />
              </button>
            </template>
          </ListRow>
        </template>
      </div>
    </div>
    <template #foot>
      <div class="flex gap-2">
        <button
          type="button"
          class="pbtn !min-h-11"
          :disabled="!targets.length"
          title="Lần sau bấm một cái là đủ nhóm"
          @click="emit('save')"
        >
          Lưu thành bộ
        </button>
        <button type="button" class="pbtn is-main !min-h-11 flex-1" @click="emit('close')">
          {{ targets.length ? `Xong, ${targets.length} nhóm` : 'Xong' }}
        </button>
      </div>
    </template>
  </SidePanel>
</template>
