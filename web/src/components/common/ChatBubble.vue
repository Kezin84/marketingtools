<script setup lang="ts">
import { computed } from 'vue';
import { Forward, MoreHorizontal } from 'lucide-vue-next';
import CallBubble from '@/components/common/CallBubble.vue';
import AppleEmoji from '@/components/common/AppleEmoji.vue';
import FileBubble from '@/components/telegram/FileBubble.vue';
import MessageMeta from '@/components/telegram/MessageMeta.vue';
import TgSticker from '@/components/telegram/TgSticker.vue';
import VideoBubble from '@/components/telegram/VideoBubble.vue';
import VoiceBubble from '@/components/telegram/VoiceBubble.vue';
import MessageTranslation from '@/components/voice/MessageTranslation.vue';
import { mediaWidth, nameColor, type BubbleView } from '@/utils/chatLook';
import { sentByTag } from '@/utils/sentBy';

/** Một dòng trong khung chat, dùng chung cho mọi nền tảng trừ Telegram. Màu lấy từ data-chat. */
const props = defineProps<{
  view: BubbleView;
  /** Tin vừa tới lúc đang mở khung chat */
  arrived?: boolean;
  /** Tải trước khung hình đầu làm ảnh bìa video */
  peekVideo?: boolean;
  /** Mã cuộc trò chuyện cho tính năng dịch & nhận diện ngôn ngữ */
  convKey?: string;
  /** Chữ gốc không định dạng để dịch */
  plainText?: string;
  /** Người dùng bấm Dịch từ menu tin nhắn */
  translateManual?: boolean;
  /** Vài tin gần nhất làm ngữ cảnh dịch */
  translateContext?: string[];
}>();
const emit = defineEmits<{
  menu: [e: MouseEvent];
  react: [emoji: string];
  zoom: [url: string];
  sticker: [];
  jump: [id: string];
  closeTranslate: [];
}>();

const GRID_WIDTH = 300;
const bare = computed(() => Boolean(props.view.sticker) || props.view.bigEmoji);
const single = computed(() => (props.view.visuals.length === 1 ? props.view.visuals[0] : null));
/** Ảnh không kèm gì khác: giờ gửi nằm đè lên ảnh */
const floating = computed(() => {
  const v = props.view;
  return v.visuals.length > 0 && !v.html && !v.note && !v.files.length && !v.reactions.length;
});
/** Số ảnh lẻ thì ảnh cuối nằm ngang cả hàng */
const wide = (i: number): boolean =>
  !single.value && props.view.visuals.length % 2 === 1 && i === props.view.visuals.length - 1;
const heading = computed(() => {
  const v = props.view;
  return Boolean(v.name || v.forwarded || v.quoted);
});
/** Rỗng = ảnh chưa biết cỡ, để theo ảnh */
const width = computed(() => {
  const one = single.value;
  if (!props.view.visuals.length) return '';
  if (!one) return `${GRID_WIDTH}px`;
  const fit = mediaWidth(one.w, one.h);
  if (fit) return `${Math.max(190, Math.min(fit, one.w || fit))}px`;
  return one.kind === 'video' ? `${GRID_WIDTH}px` : '';
});
/** Chừa chỗ cuối dòng chữ cho giờ gửi và dấu tích */
const metaWidth = computed(
  () =>
    `${42 + (props.view.state ? 18 : 0) + (props.view.edited ? 40 : 0) + (sentByTag(props.view.sentBy)?.width || 0)}px`
);
const meta = computed(() => ({
  at: props.view.at,
  edited: props.view.edited,
  sentBy: props.view.sentBy,
  state: props.view.state,
}));
</script>

<template>
  <div :data-msg="view.id" class="rounded-2xl">
    <div v-if="view.day" class="flex justify-center pt-3 pb-1">
      <span class="rounded-full bg-[#1e2c3a] px-3 py-1 text-xs font-medium text-slate-200">
        {{ view.day }}
      </span>
    </div>
    <p v-if="view.notice" class="mt-2 flex justify-center px-6">
      <span class="rounded-2xl bg-[#1e2c3a]/80 px-3 py-1 text-center text-xs text-slate-300">
        {{ view.notice }}
      </span>
    </p>
    <div
      v-else
      class="group flex items-end gap-1.5 lg:gap-2"
      :class="[
        view.first ? 'mt-2.5' : 'mt-[3px]',
        view.mine ? 'origin-bottom-right flex-row-reverse' : 'origin-bottom-left',
        arrived ? 'msg-in' : '',
      ]"
      @contextmenu="emit('menu', $event)"
    >
      <!-- Nhắn liền nhau thì chỉ tin cuối có ảnh đại diện -->
      <template v-if="!view.mine">
        <slot v-if="view.last" name="avatar" />
        <span v-else class="w-8 shrink-0" />
      </template>

      <div
        class="relative min-w-0 text-[15px]"
        :class="[
          view.mine ? 'tg-out' : '',
          view.state === 'pending' ? 'opacity-85' : '',
          bare
            ? `flex max-w-[82%] flex-col ${view.mine ? 'items-end' : 'items-start'}`
            : [
                'overflow-hidden rounded-[14px] text-slate-100',
                view.state === 'failed'
                  ? 'bg-rose-900/75 ring-1 ring-rose-500/50'
                  : view.mine
                    ? 'bg-(--chat-own)'
                    : 'bg-[#182533]',
                view.last ? (view.mine ? 'rounded-br-[4px]' : 'rounded-bl-[4px]') : '',
                view.visuals.length
                  ? width
                    ? 'max-w-[82%]'
                    : 'max-w-[285px] lg:max-w-[330px]'
                  : 'max-w-[82%] px-2.5 py-1.5 lg:max-w-[min(72%,680px)]',
              ],
        ]"
        :style="{ '--meta-w': metaWidth, width: width || undefined }"
      >
        <!-- Tên người gửi, tin chuyển tiếp, tin được trả lời -->
        <div
          v-if="heading"
          class="max-w-full"
          :class="
            view.visuals.length
              ? 'px-2.5 py-1.5'
              : bare
                ? 'mb-1 rounded-xl bg-[#182533]/90 px-2.5 py-1.5'
                : ''
          "
        >
          <p
            v-if="view.name"
            class="truncate text-[13px] leading-5 font-semibold"
            :style="{ color: nameColor(view.name) }"
          >
            {{ view.name }}
          </p>
          <p
            v-if="view.forwarded"
            class="flex items-center gap-1 text-[12px] font-medium text-(--chat-tick)"
          >
            <Forward class="h-3 w-3 shrink-0" /> Tin chuyển tiếp
          </p>
          <component
            :is="view.quoted.id ? 'button' : 'div'"
            v-if="view.quoted"
            class="block w-full max-w-full overflow-hidden rounded-md border-l-[3px] border-(--chat-tick) bg-white/[0.07] px-2 py-1 text-left text-[13px] leading-[18px]"
            :class="[
              view.quoted.id ? 'cursor-pointer hover:bg-white/10' : '',
              view.visuals.length || bare ? '' : 'mt-0.5 mb-1',
            ]"
            :title="view.quoted.id ? 'Tới tin được trả lời' : undefined"
            @click="view.quoted.id && emit('jump', view.quoted.id)"
          >
            <span v-if="view.quoted.name" class="block truncate font-semibold text-(--chat-tick)">
              {{ view.quoted.name }}
            </span>
            <span class="block truncate text-slate-300">{{ view.quoted.text }}</span>
          </component>
        </div>

        <button
          v-if="view.sticker"
          type="button"
          class="block cursor-pointer"
          title="Xem nhãn dán"
          @click="emit('sticker')"
        >
          <TgSticker v-if="view.stickerMoves" account="" :src="view.sticker" class="h-36 w-36" />
          <img
            v-else
            :src="view.sticker"
            alt="Nhãn dán"
            loading="lazy"
            referrerpolicy="no-referrer"
            class="h-36 w-36 object-contain"
          />
        </button>
        <div
          v-else-if="view.bigEmoji"
          class="tg-html px-1 text-[44px] !leading-[1.3]"
          v-html="view.html"
        />

        <div
          v-else-if="view.visuals.length"
          class="relative"
          :class="view.visuals.length > 1 ? 'grid grid-cols-2 gap-0.5' : ''"
        >
          <template v-for="(a, i) in view.visuals" :key="i">
            <video
              v-if="a.kind === 'video' && a.gif"
              :src="a.url"
              :width="a.w || undefined"
              :height="a.h || undefined"
              autoplay
              loop
              muted
              playsinline
              disablepictureinpicture
              aria-label="GIF"
              class="h-auto max-h-[460px] min-h-20 w-full bg-black/20 object-cover"
            />
            <VideoBubble
              v-else-if="a.kind === 'video'"
              :src="a.url"
              :peek="peekVideo"
              :w="single ? a.w : wide(i) ? 2 : 1"
              :h="single ? a.h : 1"
              :class="wide(i) ? 'col-span-2' : ''"
            >
              <MessageMeta
                v-if="floating && single"
                class="pointer-events-none absolute right-2 bottom-2 rounded-full bg-black/60 px-2 py-1 text-white"
                v-bind="meta"
              />
            </VideoBubble>
            <button
              v-else
              type="button"
              class="block w-full min-w-0 cursor-pointer"
              :class="wide(i) ? 'col-span-2' : ''"
              title="Xem ảnh lớn"
              @click="emit('zoom', a.url)"
            >
              <img
                :src="a.url"
                :alt="a.name || 'Ảnh'"
                loading="lazy"
                referrerpolicy="no-referrer"
                :width="a.w || undefined"
                :height="a.h || undefined"
                class="w-full bg-black/20 object-cover"
                :class="
                  single
                    ? 'h-auto max-h-[460px] min-h-20 min-w-44'
                    : wide(i)
                      ? 'aspect-[2/1]'
                      : 'aspect-square'
                "
              />
            </button>
          </template>
          <MessageMeta
            v-if="floating && (single?.kind !== 'video' || single.gif)"
            class="pointer-events-none absolute right-2 bottom-2 rounded-full bg-black/60 px-2 py-1 text-white"
            v-bind="meta"
          />
        </div>

        <CallBubble v-if="view.call" :call="view.call" :mine="view.mine" :spaced="!view.reactions.length" />
        <VoiceBubble
          v-if="view.voice"
          :src="view.voice"
          :duration="view.voiceInfo && view.voiceInfo.ms / 1000"
          :wave="view.voiceInfo?.wave"
          :conv-key="convKey"
          class="py-0.5"
        />
        <FileBubble
          v-for="(f, i) in view.files"
          :key="i"
          :src="f.url"
          :name="f.name"
          :size="f.size"
          class="min-w-60 py-0.5"
          :class="view.html ? 'mb-1' : ''"
        />

        <!-- Chữ và cảm xúc. Người gọi đã khử HTML trong view.html -->
        <div
          v-if="!bare && (view.html || view.note || view.reactions.length)"
          :class="view.visuals.length ? 'px-2.5 py-1.5' : ''"
        >
          <div
            v-if="view.html"
            class="tg-html"
            :class="view.reactions.length ? '' : 'tg-meta-space'"
            v-html="view.html"
          />
          <p
            v-else-if="view.note"
            class="text-sm text-white/65 italic"
            :class="view.reactions.length ? '' : 'tg-meta-space'"
          >
            {{ view.note }}
          </p>
          <MessageTranslation
            v-if="convKey && plainText"
            :text="plainText"
            :conv-key="convKey"
            :mine="view.mine"
            :manual="translateManual"
            :context="translateContext"
            @close="emit('closeTranslate')"
          />
        </div>

        <MessageMeta
          v-if="bare"
          class="mt-0.5 rounded-full bg-black/55 px-2 py-1 text-white"
          v-bind="meta"
        />
        <MessageMeta
          v-else-if="!floating"
          class="absolute right-2.5 bottom-[7px] text-white/60"
          v-bind="meta"
        />
        <div
          v-if="view.reactions.length"
          class="flex flex-wrap items-center gap-1"
          :class="[
            bare ? 'mt-1' : 'tg-meta-space',
            view.visuals.length ? 'px-2.5 pb-1.5' : '',
            view.visuals.length && !view.html ? '-mt-1.5' : bare ? '' : 'mt-1',
          ]"
        >
          <component
            :is="x.mine ? 'button' : 'span'"
            v-for="x in view.reactions"
            :key="`${x.mine}${x.emoji}`"
            class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] leading-none font-semibold"
            :class="
              x.mine
                ? 'cursor-pointer bg-(--chat-accent) text-white hover:brightness-110'
                : bare
                  ? 'bg-black/55 text-slate-100'
                  : 'bg-white/10 text-slate-100'
            "
            :title="x.title"
            @click="x.mine && emit('react', x.emoji)"
          >
            <AppleEmoji :emoji="x.emoji" :size="16" />
            <span v-if="x.count > 1">{{ x.count }}</span>
          </component>
        </div>
      </div>

      <button
        v-if="view.state !== 'pending'"
        type="button"
        class="mb-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-800 hover:text-white lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100"
        title="Tuỳ chọn tin nhắn (hoặc chuột phải)"
        aria-label="Tuỳ chọn tin nhắn"
        @click.stop="emit('menu', $event)"
      >
        <MoreHorizontal class="h-4 w-4" />
      </button>
    </div>
    <slot />
  </div>
</template>
