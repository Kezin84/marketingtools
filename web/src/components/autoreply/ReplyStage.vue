<script setup lang="ts">
import { computed } from 'vue';
import { Check, Clock, X } from 'lucide-vue-next';
import ChatStage from '@/components/page/ChatStage.vue';
import StageBubble from '@/components/page/StageBubble.vue';
import TelegramBubble from '@/components/page/TelegramBubble.vue';
import type { AutoReplyMenuOption, AutoReplyRuleConfig, MediaAttachment } from '@/types';
import { menuButtons, type AutoReplyChannel } from '@/utils/autoReplyMenu';
import { waitText, type ReplyPart, type SendLabel } from '@/utils/replyParts';

/** Xem trước như khách: khách nhắn gì thì máy trả lời gì. Bấm vào tin của mình để sửa tin đó. */
const props = defineProps<{
  rule: AutoReplyRuleConfig;
  part: ReplyPart;
  nick: string;
  channel: AutoReplyChannel;
  /** Đang theo Mẫu chung nên không sửa được */
  locked: boolean;
  /** Tin đang mở để nhập nội dung, rỗng = không có */
  picked: string;
  /** Khách có nhận được tin này không */
  stateOf: (key: string) => SendLabel;
}>();
const emit = defineEmits<{ pick: [key: string] }>();
const TONES = {
  yes: { icon: Check, look: 'bg-[#1f7a45] text-white' },
  wait: { icon: Clock, look: 'bg-[#8a5d10] text-[#ffe2a6]' },
  no: { icon: X, look: 'bg-[#1c2935] text-slate-300' },
} as const;

type Step =
  | { id: string; kind: 'note'; text: string }
  | { id: string; kind: 'other'; text: string }
  | {
      id: string;
      kind: 'own';
      key: string;
      html: string;
      files: MediaAttachment[];
      lines: string;
      empty: string;
      buttons: string[];
    };

/** Nhiều quá thì xem trước vài bộ đầu, phần còn lại mở trong bảng cài đặt */
const MAX_SETS = 12;
const hasButtons = computed(() => props.channel === 'page' || props.channel === 'facebook');
const fill = (s: string): string =>
  s.replace(/\{name\}/gi, 'Lan').replace(/\{nick\}/gi, props.nick.replace(/[<>&]/g, ''));
const escape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const numbered = (list: AutoReplyMenuOption[]): string =>
  list.map((o, i) => `${i + 1}. ${o.title.trim() || '…'}`).join('\n');

let n = 0;
const note = (text: string): Step => ({ id: `n${n++}`, kind: 'note', text });
const other = (text: string): Step => ({ id: `o${n++}`, kind: 'other', text });
function own(
  key: string,
  html: string,
  files: MediaAttachment[] = [],
  extra: { lines?: string; empty?: string; buttons?: string[] } = {}
): Step {
  return {
    id: key,
    kind: 'own',
    key,
    html: fill(html),
    files,
    lines: extra.lines || '',
    empty: extra.empty || 'Chưa soạn, bấm vào đây để nhập nội dung',
    buttons: extra.buttons || [],
  };
}

const steps = computed<Step[]>(() => {
  n = 0;
  const r = props.rule;
  const menu = (): Step[] =>
    r.menuEnabled || props.part === 'menu'
      ? [
          own('menu', r.menuIntro, r.menuAttachments, {
            lines: numbered(r.menuOptions),
            buttons: hasButtons.value ? menuButtons(r.menuOptions) : [],
          }),
        ]
      : [];
  switch (props.part) {
    case 'new':
    case 'returning':
      return [
        note(
          props.part === 'new'
            ? 'Khách nhắn lần đầu'
            : `Khách cũ, ${r.returningDays} ngày chưa nhắn gì`
        ),
        other('Chào shop, cho mình hỏi chút ạ'),
        own('greeting', r.greetingHtml, r.greetingAttachments),
        ...menu(),
      ];
    case 'menu': {
      const out: Step[] = [other('menu'), ...menu()];
      const walk = (list: AutoReplyMenuOption[]): void => {
        list.forEach((o, i) => {
          out.push(other(String(i + 1)));
          const sub = o.action === 'submenu';
          out.push(
            own(
              `opt:${o.id}`,
              o.replyHtml || (sub ? escape(o.title.trim()) : ''),
              o.replyAttachments,
              {
                lines: sub ? numbered(o.children) : o.action === 'reply' ? r.menuFooter.trim() : '',
                empty:
                  o.action === 'human'
                    ? 'Không nhắn gì, chỉ báo về máy bạn'
                    : `Mục "${o.title.trim() || i + 1}" chưa soạn câu trả lời`,
              }
            )
          );
          if (o.action === 'human') out.push(note('Báo về máy bạn, menu tạm nghỉ với khách này'));
          if (sub) walk(o.children);
        });
      };
      walk(r.menuOptions);
      return out;
    }
    case 'timed':
      return [
        note(`Khách nhắn lúc ${r.timedStartTime}`),
        other('Shop ơi, còn ai trực không ạ?'),
        own('timed', r.timedHtml, r.timedAttachments),
        ...(r.menuEnabled ? menu() : []),
      ];
    case 'ask': {
      const out: Step[] = [];
      for (const s of r.askSets.slice(0, MAX_SETS)) {
        const word = s.keywords[0] || s.name.trim();
        out.push(other(word ? `Shop ơi, còn ${word} không?` : 'Chưa có từ khoá'));
        out.push(own(`ask:${s.id}`, s.replyHtml, s.replyAttachments));
      }
      if (r.askSets.length > MAX_SETS) {
        out.push(note(`Còn ${r.askSets.length - MAX_SETS} bộ nữa trong phần Cài đặt`));
      }
      out.push(note('Không trúng bộ nào'));
      out.push(other('Món khác còn không ạ?'));
      out.push(own(`say:${r.askDefault}`, escape(r.askReplies[r.askDefault])));
      if (r.askDefault !== 'check') {
        out.push(other('Giá bao nhiêu vậy ạ?'));
        out.push(own('say:check', escape(r.askReplies.check)));
      }
      return out;
    }
    case 'follow':
      return r.followSteps.flatMap((s, i) => [
        note(`Khách im ${i ? 'thêm ' : ''}${waitText(s.delayMinutes)}`),
        own(`follow:${i}`, s.html, s.attachments),
      ]);
    default:
      return [];
  }
});
</script>

<template>
  <ChatStage :note="locked ? 'Xem như khách, theo Mẫu chung' : 'Xem như khách, bấm vào tin để sửa'">
    <slot />
    <template v-for="s in steps" :key="s.id">
      <span
        v-if="s.kind === 'note'"
        class="mx-auto mt-2 rounded-full bg-[#1c2935]/90 px-3 py-1 text-center text-xs text-slate-300"
        >{{ s.text }}</span
      >
      <StageBubble v-else-if="s.kind === 'other'" side="other">
        <template #avatar>
          <span
            class="flex h-8 w-8 items-center justify-center rounded-full bg-[#42525f] text-xs font-bold text-white"
            aria-hidden="true"
            >K</span
          >
        </template>
        {{ s.text }}
      </StageBubble>
      <template v-else>
        <TelegramBubble
          :html="s.html"
          :files="s.files"
          tag="tự động"
          :press="!locked"
          :on="!locked && picked === s.key"
          @click="!locked && emit('pick', s.key)"
        >
          <p v-if="!s.html.trim() && !s.files.length" class="opacity-75">{{ s.empty }}</p>
          <p v-if="s.lines" class="mt-1.5 break-words whitespace-pre-line">{{ s.lines }}</p>
        </TelegramBubble>
        <div v-if="s.buttons.length" class="-mt-1 flex flex-wrap justify-end gap-1.5">
          <span
            v-for="(b, i) in s.buttons"
            :key="i"
            class="rounded-full border border-(--chat-tick)/50 px-3 py-1 text-xs font-semibold text-(--chat-tick)"
            >{{ b }}</span
          >
        </div>
        <span
          v-for="state in [stateOf(s.key)]"
          :key="state.text"
          :data-send="state.tone"
          class="-mt-1 flex w-fit max-w-full items-center gap-1 self-end rounded-full px-2.5 py-0.5 text-xs font-semibold"
          :class="TONES[state.tone].look"
        >
          <component :is="TONES[state.tone].icon" class="h-3.5 w-3.5 shrink-0" /> {{ state.text }}
        </span>
      </template>
    </template>
  </ChatStage>
</template>
