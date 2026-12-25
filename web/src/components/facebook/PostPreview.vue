<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Globe2, Lock, MessageCircle, Play, Share2, ThumbsUp, Users } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { expandSpin } from '@/utils/spintax';
import { facebookPagePicture, type PersonalPost, type PostExtras } from '@/utils/facebookApi';
import { renderFacebookText } from '@/utils/facebookText';
import { feelingOf, type DraftFile } from '@/utils/postExtras';

/** Bài đang soạn, vẽ lại giống thẻ bài viết trên Facebook. */
const props = defineProps<{
  name: string;
  pageId?: string;
  accountId?: string;
  text: string;
  files: DraftFile[];
  extras: PostExtras;
  /** Giờ hiện dưới tên */
  when: string;
  audience?: PersonalPost['audience'];
  firstComment?: string;
}>();

/** Facebook gấp bài dài và phóng to bài ngắn không có ảnh */
const LONG_TEXT = 477;
const LONG_LINES = 6;
const BIG_TEXT = 85;
const MAX_TILES = 5;

const authStore = useAuthStore();
const expanded = ref(false);
const url = (f: DraftFile) => buildUploadedMediaUrl(f.filename, authStore.idToken || '');

const feeling = computed(() => feelingOf(props.extras.feeling));
const withText = computed(() => {
  if (props.pageId) return '';
  const names = props.extras.tags.map((t) => t.name);
  if (names.length <= 2) return names.join(' và ');
  return `${names[0]} và ${names.length - 1} người khác`;
});
const body = computed(() => expandSpin(props.text.trim(), { pick: () => 0 }));
const big = computed(() => props.files.length === 0 && body.value.length <= BIG_TEXT && !body.value.includes('\n\n'));
const long = computed(
  () => body.value.length > LONG_TEXT || body.value.split('\n').length > LONG_LINES
);
/** Cắt theo tên Trang được gắn thẻ, phần lẻ là thẻ */
const segments = computed(() => {
  const names = props.pageId
    ? [...props.extras.tags].map((t) => t.name).sort((a, b) => b.length - a.length)
    : [];
  if (names.length === 0) return [{ tag: false, text: body.value }];
  const any = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return body.value
    .split(new RegExp(`@(${any})`))
    .map((text, i) => ({ tag: i % 2 === 1, text }))
    .filter((s) => s.text);
});
const linkHost = computed(() => {
  if (props.files.length) return '';
  const found = body.value.match(/https?:\/\/[^\s<>"]+/i)?.[0];
  try {
    return found ? new URL(found).hostname.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
});

const video = computed(() => props.files.find((f) => f.mimeType.startsWith('video/')));
const photos = computed(() => props.files.filter((f) => f.mimeType.startsWith('image/')));
const tiles = computed(() => photos.value.slice(0, MAX_TILES));
const hiddenCount = computed(() => photos.value.length - tiles.value.length);
/** Ảnh đầu đứng hay ngang quyết định kiểu xếp */
const portrait = ref(false);
watch(
  () => photos.value[0]?.id,
  () => (portrait.value = false)
);
function measure(e: Event, index: number): void {
  const img = e.target as HTMLImageElement;
  if (index === 0) portrait.value = img.naturalHeight > img.naturalWidth;
}

const grid = computed(() => {
  const n = tiles.value.length;
  if (n === 1) return { box: '', first: '', rest: '' };
  if (n === 2) {
    return portrait.value
      ? { box: 'grid-cols-2 aspect-square', first: '', rest: '' }
      : { box: 'grid-rows-2 aspect-square', first: '', rest: '' };
  }
  if (n === 5) return { box: 'grid-cols-6 grid-rows-[3fr_2fr] aspect-square', first: 'col-span-3', rest: 'col-span-2' };
  const side = n - 1;
  return portrait.value
    ? { box: `${side === 2 ? 'grid-rows-2' : 'grid-rows-3'} grid-cols-[2fr_1fr] aspect-square`, first: side === 2 ? 'row-span-2' : 'row-span-3', rest: '' }
    : { box: `${side === 2 ? 'grid-cols-2' : 'grid-cols-3'} grid-rows-[2fr_1fr] aspect-square`, first: side === 2 ? 'col-span-2' : 'col-span-3', rest: '' };
});
const tileClass = (i: number): string => {
  if (tiles.value.length === 5) return i < 2 ? grid.value.first : grid.value.rest;
  return i === 0 ? grid.value.first : grid.value.rest;
};
const audienceIcon = computed(() =>
  props.audience === 'SELF' ? Lock : props.audience === 'FRIENDS' ? Users : Globe2
);
</script>

<template>
  <article
    aria-label="Xem trước bài đăng"
    class="mx-auto w-full max-w-[500px] overflow-hidden rounded-xl bg-white text-[15px] leading-5 text-[#050505] shadow-lg"
  >
    <header class="flex items-start gap-2 px-4 pt-3">
      <FacebookAvatar v-if="pageId" :src="facebookPagePicture(pageId)" :name="name" />
      <MessengerNickAvatar v-else :id="accountId || ''" />
      <div class="min-w-0 flex-1">
        <p class="break-words">
          <b class="font-semibold">{{ name }}</b>
          <template v-if="feeling">
            {{ ' đang' }} {{ feeling.emoji }} cảm thấy <b class="font-semibold">{{ feeling.label }}</b>
          </template>
          <template v-if="withText">
            {{ feeling ? ' cùng' : ' đang cùng' }} với <b class="font-semibold">{{ withText }}</b>
          </template>
          <template v-if="extras.place">
            {{ ' tại' }} <b class="font-semibold">{{ extras.place.name }}</b>
          </template>
          <template v-if="feeling || withText || extras.place">.</template>
        </p>
        <p class="mt-0.5 flex items-center gap-1 text-[13px] text-[#65676b]">
          {{ when }} · <component :is="audienceIcon" class="h-3 w-3" />
        </p>
      </div>
    </header>

    <div v-if="body" class="px-4 pt-2 pb-3">
      <!-- eslint-disable vue/no-v-html -->
      <p
        class="break-words whitespace-pre-wrap [&_a]:text-[#0064d1]"
        :class="[big ? 'text-2xl leading-7' : '', long && !expanded ? 'line-clamp-5' : '']"
      ><template v-for="(s, i) in segments" :key="i"><b v-if="s.tag" class="font-semibold text-[#0064d1]">{{ s.text }}</b><span v-else v-html="renderFacebookText(s.text)" /></template></p>
      <button
        v-if="long"
        type="button"
        class="font-semibold text-[#65676b] hover:underline"
        @click="expanded = !expanded"
      >
        {{ expanded ? 'Thu gọn' : 'Xem thêm' }}
      </button>
    </div>
    <p v-else-if="files.length === 0" class="px-4 py-6 text-center text-[#65676b]">
      Viết nội dung hoặc thêm ảnh để xem trước.
    </p>
    <div v-else class="h-3" />

    <div v-if="video" class="relative bg-black">
      <video :src="url(video)" controls preload="metadata" class="max-h-[600px] w-full" />
      <Play class="pointer-events-none absolute top-3 right-3 h-5 w-5 text-white/80" />
    </div>
    <img
      v-else-if="tiles.length === 1"
      :src="url(tiles[0])"
      :alt="tiles[0].alt || ''"
      class="max-h-[625px] w-full bg-[#f0f2f5] object-cover"
    />
    <div v-else-if="tiles.length" class="grid gap-0.5" :class="grid.box">
      <div v-for="(f, i) in tiles" :key="f.id" class="relative min-h-0 min-w-0" :class="tileClass(i)">
        <img
          :src="url(f)"
          :alt="f.alt || ''"
          class="absolute inset-0 h-full w-full object-cover"
          @load="measure($event, i)"
        />
        <span
          v-if="hiddenCount && i === tiles.length - 1"
          class="absolute inset-0 flex items-center justify-center bg-black/45 text-3xl font-semibold text-white"
          >+{{ hiddenCount }}</span
        >
      </div>
    </div>
    <div v-else-if="linkHost" class="border-y border-[#ced0d4] bg-[#f0f2f5] px-4 py-3">
      <p class="text-[13px] text-[#65676b] uppercase">{{ linkHost }}</p>
      <p class="text-[13px] text-[#65676b]">Ảnh và tiêu đề của link do Facebook tự lấy lúc đăng.</p>
    </div>

    <footer class="mx-4 grid grid-cols-3 border-t border-[#ced0d4] py-1 text-[#65676b]">
      <span
        v-for="a in [
          { label: 'Thích', icon: ThumbsUp },
          { label: 'Bình luận', icon: MessageCircle },
          { label: 'Chia sẻ', icon: Share2 },
        ]"
        :key="a.label"
        class="flex items-center justify-center gap-1.5 py-1.5 text-[13px] font-semibold"
      >
        <component :is="a.icon" class="h-4 w-4" />{{ a.label }}
      </span>
    </footer>
    <div v-if="firstComment?.trim()" class="flex gap-2 px-4 pb-3">
      <FacebookAvatar :src="pageId ? facebookPagePicture(pageId) : ''" :name="name" size="sm" />
      <p class="min-w-0 rounded-2xl bg-[#f0f2f5] px-3 py-2 text-[13px] break-words [&_a]:text-[#0064d1]">
        <b class="block font-semibold">{{ name }}</b>
        <span v-html="renderFacebookText(firstComment.trim())" />
      </p>
    </div>
  </article>
</template>
