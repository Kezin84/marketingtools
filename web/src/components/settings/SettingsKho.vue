<script setup lang="ts">
import { computed, ref } from 'vue';
import { FolderOpen, PenLine, Plus, Search, Trash2 } from 'lucide-vue-next';
import TelegramMediaGrid, { type MediaGridItem } from '@/components/common/TelegramMediaGrid.vue';
import KhoNickAvatar from '@/components/kho/KhoNickAvatar.vue';
import VoiceBubble from '@/components/telegram/VoiceBubble.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useInboxStore } from '@/stores/inbox';
import { useKhoStore } from '@/stores/kho';
import { isVoice, khoText, SHARED, SHARED_NAME, useKhoNicks, type KhoItem } from '@/utils/kho';
import { foldText } from '@/utils/listChips';
import { renderTelegramHtmlSafe } from '@/utils/telegramFormat';

/** Xem và sửa Kho nội dung của mọi nick. Lúc chat thì mở kho ngay cạnh khung chat. */
const auth = useAuthStore();
const inbox = useInboxStore();
const kho = useKhoStore();
const nicks = useKhoNicks();

const nickOf = (key: string) => nicks.value.find((n) => n.key === key);
const whose = (key: string): string =>
  key === SHARED ? SHARED_NAME : nickOf(key)?.name || 'Nick đã gỡ';

const search = ref('');
const picked = ref('');
/** Chỉ kể những kho đang có mục */
const stores = computed(() =>
  [SHARED, ...nicks.value.map((n) => n.key), ...inbox.library.map((i) => i.accountId)]
    .filter((key, i, all) => all.indexOf(key) === i && kho.itemsOf(key).length)
    .map((key) => ({ key, name: whose(key), count: kho.itemsOf(key).length }))
);
const shown = computed(() => {
  const needle = foldText(search.value.trim());
  return stores.value
    .filter((s) => !picked.value || s.key === picked.value)
    .flatMap((s) => kho.itemsOf(s.key))
    .filter((i) =>
      foldText(`/${i.shortcut} ${i.title} ${khoText(i)} ${whose(i.accountId)}`).includes(needle)
    );
});
const fileUrl = (name: string): string => buildUploadedMediaUrl(name, auth.idToken || '');
const pictures = (item: KhoItem): MediaGridItem[] =>
  (item.attachments || []).map((att) => ({
    id: att.id,
    src: fileUrl(att.filename),
    kind: att.kind,
    alt: att.originalName,
    spoiler: att.spoiler,
  }));
</script>

<template>
  <div v-if="inbox.library.length > 5 || stores.length > 1" class="flex flex-wrap gap-2.5">
    <label
      class="flex h-[42px] min-w-48 flex-1 items-center gap-2.5 rounded-full bg-[#17212b] px-3.5 ring-(--chat-accent) focus-within:ring-1"
    >
      <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
      <input
        v-model="search"
        type="search"
        placeholder="Tìm trong kho"
        aria-label="Tìm trong kho"
        class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px]"
      />
    </label>
    <select v-model="picked" aria-label="Xem kho nào" class="field w-auto! max-w-full">
      <option value="">Tất cả các kho</option>
      <option v-for="s in stores" :key="s.key" :value="s.key">{{ s.name }} ({{ s.count }})</option>
    </select>
  </div>

  <div v-if="!inbox.library.length" class="pcard py-12 text-center">
    <FolderOpen class="mx-auto h-8 w-8 text-[#7f8fa0]" />
    <p class="mt-3 font-semibold text-white">Kho chưa có gì</p>
    <p class="mt-1 text-[13px] text-[#93a3b4]">
      Soạn sẵn số tài khoản, bảng giá, ảnh hàng. Lúc chat bấm hình thư mục là lấy được.
    </p>
    <button type="button" class="pbtn is-main mt-4" @click="kho.add()">
      <Plus class="h-4 w-4" /> Thêm vào kho
    </button>
  </div>
  <p v-else-if="!shown.length" class="py-10 text-center text-[#93a3b4]">Không có mục nào khớp.</p>

  <article v-for="item in shown" :key="item.id" class="pcard">
    <header class="flex items-center gap-3">
      <KhoNickAvatar :nick="nickOf(item.accountId)" big />
      <div class="min-w-0 flex-1">
        <h3 class="truncate font-semibold text-white">
          {{ item.title || item.shortcut }}
          <span v-if="item.shortcut" class="text-(--chat-tick)">/{{ item.shortcut }}</span>
        </h3>
        <p class="truncate text-[13px] text-[#93a3b4]">{{ whose(item.accountId) }}</p>
      </div>
      <button
        type="button"
        class="icon-btn"
        :aria-label="`Sửa ${item.title}`"
        title="Sửa"
        @click="kho.edit(item)"
      >
        <PenLine class="h-4.5 w-4.5" />
      </button>
      <button
        type="button"
        class="icon-btn"
        :aria-label="`Xoá ${item.title}`"
        title="Xoá"
        @click="kho.remove(item)"
      >
        <Trash2 class="h-4.5 w-4.5" />
      </button>
    </header>
    <div
      v-if="item.attachments?.length || item.content"
      class="mt-2.5 w-fit max-w-[min(420px,100%)] overflow-hidden rounded-2xl rounded-br-md bg-(--chat-own)"
    >
      <VoiceBubble
        v-if="isVoice(item)"
        class="px-3 py-2"
        :src="fileUrl(item.attachments![0].filename)"
        :duration="item.attachments![0].voice!.ms / 1000"
        :wave="item.attachments![0].voice!.wave"
      />
      <TelegramMediaGrid
        v-else-if="item.attachments?.length"
        :items="pictures(item)"
        :compact="true"
        :inline-single-video="false"
      />
      <!-- eslint-disable-next-line vue/no-v-html -->
      <div
        v-if="item.content"
        class="tg-html px-3 py-2 break-words text-white"
        v-html="renderTelegramHtmlSafe(item.content)"
      />
    </div>
  </article>
</template>
