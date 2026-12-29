<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Download, Loader2, Plus, Search, Settings2 } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import GroupPanel from '@/components/facebook/groups/GroupPanel.vue';
import PageManagerSelect from '@/components/facebook/PageManagerSelect.vue';
import NickTick from '@/components/page/NickTick.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { accKey, fbIdOf, useGroupPostsStore } from '@/stores/groupPosts';
import { useGroupShareStore, type ShareGroup } from '@/stores/groupShare';
import { useGroupShareDraftStore, type ShareAcc } from '@/stores/groupShareDraft';
import { timeAgo } from '@/utils/clock';
import { foldText } from '@/utils/listChips';
import { sayMoment } from '@/utils/postCalendar';

/** Chọn các nhóm mà một nick hoặc một Trang sẽ dùng. Mặc định gắn với store Đăng nhóm; truyền pickedIds để dùng cho trang khác. */
const props = defineProps<{
  acc: ShareAcc;
  /** Khi truyền vào thì dùng danh sách chọn bên ngoài thay vì store groupPosts */
  pickedIds?: string[];
  /** Gọn cho trang không cần kiểm tra nội quy đăng bài (ví dụ Bình luận dạo) */
  simple?: boolean;
}>();
const emit = defineEmits<{ close: []; 'update:pickedIds': [ids: string[]] }>();
const store = useGroupPostsStore();
const share = useGroupShareStore();
const accounts = useGroupShareDraftStore();

const PAGE = 100;
const key = computed(() => accKey(props.acc));
const groups = computed(() => store.groupsOf(props.acc));
const picked = computed({
  get: () => {
    const raw = props.pickedIds !== undefined ? props.pickedIds : store.draft.picks[key.value] || [];
    return raw.filter((id) => groups.value.some((g) => g.id === id));
  },
  set: (ids: string[]) => {
    if (props.pickedIds !== undefined) emit('update:pickedIds', ids);
    else store.draft.picks = { ...store.draft.picks, [key.value]: ids };
  },
});
const pickedSet = computed(() => new Set(picked.value));
const flip = (id: string): void => {
  picked.value = pickedSet.value.has(id)
    ? picked.value.filter((x) => x !== id)
    : [...picked.value, id];
};

const search = ref('');
const limit = ref(PAGE);
watch(search, () => (limit.value = PAGE));
const shown = computed(() => {
  const q = foldText(search.value.trim());
  return groups.value.filter((g) => !q || foldText(g.name).includes(q));
});
const allOn = computed(
  () => shown.value.length > 0 && shown.value.every((g) => pickedSet.value.has(g.id))
);
/** Chỉ đụng tới các nhóm đang hiện, nhóm đang bị ô tìm ẩn đi vẫn giữ nguyên */
function flipAll(): void {
  const ids = new Set(shown.value.map((g) => g.id));
  const others = picked.value.filter((id) => !ids.has(id));
  picked.value = allOn.value ? others : [...others, ...ids];
}

function say(g: ShareGroup): { text: string; warn: boolean } {
  if (props.simple) {
    if (!fbIdOf(g)) return { text: 'Thêm bằng tay nên thiếu mã nhóm, bấm Lấy nhóm mới', warn: true };
    return { text: 'Nhóm đã lưu', warn: false };
  }
  const next = store.freeAt(g);
  if (next) return { text: `Nội quy cho đăng lại từ ${sayMoment(next)}`, warn: true };
  if (store.draft.way === 'auto' && !fbIdOf(g))
    return { text: 'Thêm bằng tay nên chỉ tự bấm được', warn: true };
  const last = store.lastAt(g.id);
  return { text: last ? `Đăng ${timeAgo(last)}` : 'Chưa đăng lần nào', warn: false };
}

const editing = ref<ShareGroup | 'new' | null>(null);
const reading = computed(() => accounts.importing === props.acc.id);
const reader = computed(() => accounts.readerOf(props.acc));
</script>

<template>
  <GroupPanel
    v-if="editing"
    plain
    :group="editing === 'new' ? undefined : editing"
    :account="acc"
    @close="editing = null"
    @added="flip"
  />
  <SidePanel
    v-else
    :title="acc.option.name"
    :sub="`Đã chọn ${picked.length}/${groups.length} nhóm`"
    @close="emit('close')"
  >
    <template #actions>
      <button
        type="button"
        class="icon-btn"
        title="Thêm nhóm bằng link"
        aria-label="Thêm nhóm bằng link"
        :disabled="!share.ready"
        @click="editing = 'new'"
      >
        <Plus class="h-5 w-5" />
      </button>
    </template>

    <div v-if="acc.page && accounts.cookieNicks.length" class="mb-4">
      <p class="mb-1.5 text-[13px] text-[#93a3b4]">Đăng thay Trang bằng nick quản lý</p>
      <PageManagerSelect
        :model-value="reader"
        :page-id="acc.id"
        :page-name="acc.option.name"
        :disabled="Boolean(accounts.importing)"
        @update:model-value="accounts.setAdmin(acc.id, $event)"
      />
    </div>
    <p v-if="share.error" role="alert" class="mb-3 text-[13px] text-[#ffb4a8]">{{ share.error }}</p>
    <label
      v-if="groups.length > 6"
      class="mb-3 flex h-[40px] items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
    >
      <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
      <input
        v-model="search"
        type="search"
        placeholder="Tìm nhóm"
        aria-label="Tìm nhóm"
        class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px]"
      />
    </label>
    <div v-if="groups.length" class="mb-2 flex flex-wrap gap-1.5">
      <button type="button" class="chip" :disabled="!shown.length" @click="flipAll">
        {{ allOn ? 'Bỏ chọn hết' : `Chọn hết ${shown.length} nhóm` }}
      </button>
      <button
        type="button"
        class="chip"
        :disabled="Boolean(accounts.importing) || !share.ready || !reader"
        title="Đọc lại các nhóm đang tham gia trên Facebook"
        @click="accounts.importGroups(acc)"
      >
        <Loader2 v-if="reading" class="h-3.5 w-3.5 animate-spin" />
        <Download v-else class="h-3.5 w-3.5" />
        {{ reading ? 'Đang đọc' : 'Lấy nhóm mới' }}
      </button>
    </div>
    <ul class="-mx-2" style="--av: 38px">
      <li
        v-for="g in shown.slice(0, limit)"
        :key="g.id"
        class="flex min-h-[56px] cursor-pointer items-center gap-3 rounded-xl px-2 py-1.5"
        :class="pickedSet.has(g.id) ? 'bg-(--chat-own)/40' : 'hover:bg-white/5'"
        @click="flip(g.id)"
      >
        <FacebookAvatar :name="g.name" size="rail" />
        <div class="min-w-0 flex-1">
          <p class="truncate font-semibold text-white">{{ g.name }}</p>
          <p
            class="truncate text-[13px]"
            :class="say(g).warn ? 'text-[#ffc857]' : 'text-[#93a3b4]'"
          >
            {{ say(g).text }}
          </p>
        </div>
        <button
          type="button"
          class="icon-btn -mx-1"
          :title="`Chỉnh ${g.name}`"
          :aria-label="`Chỉnh ${g.name}`"
          @click.stop="editing = g"
        >
          <Settings2 class="h-4 w-4" />
        </button>
        <NickTick :on="pickedSet.has(g.id)" :label="`Chọn ${g.name}`" @flip="flip(g.id)" />
      </li>
    </ul>
    <button
      v-if="shown.length > limit"
      type="button"
      class="pbtn mt-2 w-full"
      @click="limit += PAGE * 2"
    >
      Xem thêm, còn {{ shown.length - limit }} nhóm
    </button>
    <p v-if="!share.ready && !share.error" class="py-10 text-center">
      <Loader2 class="mx-auto h-5 w-5 animate-spin text-(--chat-tick)" />
    </p>
    <div v-else-if="!groups.length" class="py-8 text-center text-[#93a3b4]">
      <p>{{ reading ? 'Đang đọc nhóm trên Facebook, có thể mất 2 phút.' : 'Chưa có nhóm nào.' }}</p>
      <div class="mt-4 flex flex-col items-center gap-2">
        <button
          type="button"
          class="pbtn is-main"
          :disabled="Boolean(accounts.importing) || !share.ready || !reader"
          @click="accounts.importGroups(acc)"
        >
          <Loader2 v-if="reading" class="h-4 w-4 animate-spin" />
          <Download v-else class="h-4 w-4" /> Lấy nhóm từ Facebook
        </button>
        <button type="button" class="pbtn" :disabled="!share.ready" @click="editing = 'new'">
          <Plus class="h-4 w-4" /> Thêm nhóm bằng link
        </button>
      </div>
    </div>
    <p v-else-if="!shown.length" class="py-8 text-center text-[#93a3b4]">Không có nhóm nào khớp.</p>
    <p v-if="!reader" class="mt-3 text-center text-[13px] text-[#ffc857]">
      {{
        acc.page
          ? 'Trang cần một nick quản lý đã có cookie mới lấy nhóm và tự đăng được.'
          : 'Nick này chưa có cookie nên chưa lấy nhóm và tự đăng được.'
      }}
    </p>
    <template #foot>
      <button type="button" class="pbtn is-main w-full" @click="emit('close')">
        {{ picked.length ? `Xong, chọn ${picked.length} nhóm` : 'Đóng' }}
      </button>
    </template>
  </SidePanel>
</template>
