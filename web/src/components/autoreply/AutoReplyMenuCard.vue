<script setup lang="ts">
import { computed } from 'vue';
import { ListOrdered, Sparkles, TriangleAlert } from 'lucide-vue-next';
import MenuOptionList from './MenuOptionList.vue';
import TelegramMediaGrid, { type MediaGridItem } from '@/components/common/TelegramMediaGrid.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import type { AutoReplyRuleConfig } from '@/types';
import { createSampleMenu, menuButtons, whoOf, type AutoReplyChannel } from '@/utils/autoReplyMenu';
import { renderTelegramHtmlSafe } from '@/utils/telegramFormat';

const props = defineProps<{ workerOutdated: boolean; channel: AutoReplyChannel }>();
const rule = defineModel<AutoReplyRuleConfig>('rule', { required: true });

const authStore = useAuthStore();
const who = computed(() => whoOf(props.channel));
/** Nick cá nhân không gửi được nút */
const hasButtons = computed(() => props.channel === 'page' || props.channel === 'facebook');
const buttons = computed(() => (hasButtons.value ? menuButtons(rule.value.menuOptions) : []));

const previewMedia = computed<MediaGridItem[]>(() =>
  rule.value.menuAttachments.map((att) => ({
    id: att.id,
    src: buildUploadedMediaUrl(att.filename, authStore.idToken),
    kind: att.kind,
    alt: att.originalName,
    spoiler: att.spoiler,
  }))
);
const previewIntro = computed(() =>
  rule.value.menuIntro.replace(/<[^>]+>/g, '').trim()
    ? renderTelegramHtmlSafe(rule.value.menuIntro.trim().replace(/\{name\}/gi, 'Lan'))
    : ''
);
const previewLines = computed(() =>
  rule.value.menuOptions.map((o, i) => `${i + 1}. ${o.title.trim() || '…'}`).join('\n')
);
</script>

<template>
  <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 lg:p-5">
    <div class="flex items-center justify-between gap-3">
      <div class="flex items-center gap-2.5">
        <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-500/15 text-teal-400 ring-1 ring-teal-500/30">
          <ListOrdered class="h-4.5 w-4.5" />
        </div>
        <div>
          <h3 class="text-sm font-bold text-white">2. Menu lựa chọn cho khách</h3>
          <p class="text-[11px] text-slate-400">
            {{
              channel === 'facebook'
                ? 'Trang có nút cho khách bấm. Nick cá nhân thì khách nhắn số hoặc từ khoá.'
                : `Khách ${hasButtons ? 'bấm nút, ' : ''}nhắn số hoặc từ khoá, ${who} tự trả lời đúng mục đó.`
            }}
          </p>
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-label="Bật menu lựa chọn"
        :aria-checked="rule.menuEnabled"
        class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
        :class="rule.menuEnabled ? 'bg-teal-500' : 'bg-slate-700'"
        @click="rule.menuEnabled = !rule.menuEnabled"
      >
        <span
          class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
          :class="rule.menuEnabled ? 'translate-x-5.5' : 'translate-x-1'"
        />
      </button>
    </div>

    <div v-if="rule.menuEnabled" class="space-y-4 border-t border-slate-800 pt-3.5">
      <p
        v-if="workerOutdated"
        class="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-amber-200"
      >
        <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" />
        <span>Worker trên điện thoại chưa có tính năng này. Bạn soạn và lưu trước được, menu chỉ chạy sau khi cập nhật worker.</span>
      </p>

      <div class="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_340px]">
        <div class="min-w-0 space-y-4">
          <div>
            <span class="mb-1 block font-semibold text-slate-200">Lời dẫn trước menu & ảnh</span>
            <TelegramEditor
              v-model="rule.menuIntro"
              v-model:attachments="rule.menuAttachments"
              :compact="true"
              placeholder="VD: Bạn cần gì ạ? Nhắn số giúp mình nhé:"
            />
          </div>

          <div>
            <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span class="font-semibold text-slate-200">Các mục trong menu</span>
              <button
                v-if="rule.menuOptions.length === 0"
                type="button"
                class="inline-flex items-center gap-1 rounded-lg border border-teal-500/40 bg-teal-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-teal-200 hover:bg-teal-500/20"
                @click="rule.menuOptions = createSampleMenu()"
              >
                <Sparkles class="h-3 w-3" />
                Tạo nhanh 4 mục mẫu
              </button>
            </div>
            <MenuOptionList v-model="rule.menuOptions" />
          </div>

          <div>
            <label class="block">
              <span class="mb-1 block text-[11px] text-slate-400">Dòng nhắc cuối mỗi câu trả lời</span>
              <input
                v-model="rule.menuFooter"
                type="text"
                maxlength="120"
                class="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-teal-500"
              />
            </label>
          </div>
        </div>

        <div class="min-w-0 2xl:sticky 2xl:top-0 2xl:self-start">
          <p class="mb-1 font-semibold text-slate-200">Khách sẽ thấy</p>
          <div class="overflow-hidden rounded-2xl rounded-bl-md bg-slate-800 text-slate-100">
            <TelegramMediaGrid v-if="previewMedia.length > 0" :items="previewMedia" compact :inline-single-video="false" />
            <div class="space-y-3 px-3.5 py-2.5 leading-relaxed break-words whitespace-pre-wrap">
              <div v-if="previewIntro" v-html="previewIntro" />
              <div v-if="previewLines">{{ previewLines }}</div>
            </div>
          </div>
          <div v-if="buttons.length" class="mt-2 flex flex-wrap gap-1.5" aria-label="Nút khách bấm được">
            <span
              v-for="(b, i) in buttons"
              :key="i"
              class="rounded-full border border-blue-400/60 px-3 py-1.5 text-xs font-semibold text-blue-300"
              >{{ b }}</span
            >
          </div>
          <ul class="mt-3 list-disc space-y-1 pl-4 text-[11px] text-slate-400">
            <li>
              {{
                rule.greetingEnabled
                  ? 'Menu gửi ngay sau tin chào, theo các điều kiện ở phần 1.'
                  : 'Tin chào đang tắt: menu tự gửi cho khách mới và khách cũ quay lại.'
              }}
            </li>
            <li>Tin theo khung giờ cũng kèm menu.</li>
            <li v-if="previewMedia.length > 0">
              Khách nhắn "menu" thì gửi lại cả ảnh, nhắn "0" thì chỉ gửi lại phần chữ. Tin chào có ảnh riêng hoặc chữ quá dài thì menu đi thành tin riêng.
            </li>
            <li>Khách nhắn "menu" hoặc "0" để xem lại. Số và từ khoá có tác dụng 24 giờ từ lần dùng menu gần nhất.</li>
            <li v-if="hasButtons">
              Nút{{ channel === 'facebook' ? ' (chỉ có ở Trang)' : '' }} hiện tối đa 20 ký tự và mất đi sau khi khách bấm hoặc nhắn tiếp. Danh sách số trong tin thì còn.
            </li>
            <li>Khách nhắn câu không khớp mục nào: {{ who }} im lặng, trừ câu hỏi hàng nếu bật phần 3.</li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</template>
