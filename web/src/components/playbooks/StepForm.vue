<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ImagePlus, Loader2 } from 'lucide-vue-next';
import ImageEditModal from '@/components/common/ImageEditModal.vue';
import TimeInput24 from '@/components/common/TimeInput24.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { buildUploadedMediaUrl, getAuthIdToken, uploadMediaFiles } from '@/config/firebase';
import { useToastStore } from '@/stores/toast';
import type { PlaybookStepDef, SeedingCommentStrategy, SeedingReactionStrategy } from '@/types';
import { readTelegramLink } from '@/utils/telegramLink';

/** Các việc chỉ cần điền vài ô: thả tim, nghỉ, nuôi nick, kiểm tra, đổi thông tin, việc làm tay */
const props = defineProps<{ step: PlaybookStepDef; steps: PlaybookStepDef[] }>();
const toast = useToastStore();
const c = computed(() => props.step.config);
const val = (e: Event): string => (e.target as HTMLSelectElement).value;
const lines = (raw: string): string[] =>
  raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

// Thả tim, bình luận
const EMOJIS = ['👍', '❤️', '🔥', '🎉', '👏', '😍', '🤩', '💯', '🙏', '⚡', '👌', '😂'];
const source = computed({
  get: () => c.value.seedingLinkSource || 'fixed',
  set: (v: string) => (c.value.seedingLinkSource = v as 'fixed' | 'from_batch_post'),
});
const action = computed({
  get: () => c.value.seedingActionMode || 'both',
  set: (v: string) => (c.value.seedingActionMode = v as 'both' | 'react' | 'comment'),
});
const info = computed(() => readTelegramLink(c.value.seedingLinkUrl || ''));
const emojis = computed(() => c.value.seedingReactionEmojis || ['👍', '❤️', '🔥']);
const said = ref((c.value.seedingComments || []).join('\n'));
const postsBefore = computed(() => {
  const at = props.steps.findIndex((s) => s.id === props.step.id);
  return props.steps
    .map((s, i) => ({ id: s.id, label: `Việc ${i + 1}: ${s.title}`, i, type: s.type }))
    .filter((s) => s.type === 'post_group' && (at < 0 || s.i < at));
});
function flipEmoji(e: string): void {
  const now = emojis.value;
  if (!now.includes(e)) c.value.seedingReactionEmojis = [...now, e];
  else if (now.length > 1) c.value.seedingReactionEmojis = now.filter((x) => x !== e);
}

// Nghỉ
const rest = computed({
  get: () =>
    c.value.waitUntilTime
      ? 'clock'
      : Number(c.value.waitMinMinutes) > 0 && Number(c.value.waitMaxMinutes) > 0
        ? 'range'
        : 'fixed',
  set: (v: string) => {
    const x = c.value;
    x.waitUntilTime = v === 'clock' ? x.waitUntilTime || '09:00' : '';
    x.waitMinMinutes = v === 'range' ? x.waitMinMinutes || 20 : undefined;
    x.waitMaxMinutes = v === 'range' ? x.waitMaxMinutes || 45 : undefined;
    if (v === 'fixed') x.waitMinutes ||= 30;
  },
});

const todo = ref((c.value.sopChecklist || []).join('\n'));

// Ảnh đại diện
const token = ref('');
const busy = ref(false);
const editing = ref(false);
onMounted(async () => {
  token.value = await getAuthIdToken(false).catch(() => '');
});
const face = computed(() =>
  c.value.avatarMedia?.filename && token.value
    ? buildUploadedMediaUrl(c.value.avatarMedia.filename, token.value)
    : ''
);
async function setFace(file?: File): Promise<void> {
  editing.value = false;
  if (!file?.type.startsWith('image/')) return;
  busy.value = true;
  try {
    const [m] = await uploadMediaFiles([file]);
    if (m) c.value.avatarMedia = m;
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
function onFace(e: Event): void {
  const el = e.target as HTMLInputElement;
  void setFace(el.files?.[0]);
  el.value = '';
}
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto bg-[#0e1621] p-4 text-sm lg:p-6">
    <div class="pcard mx-auto max-w-2xl space-y-5 p-4 lg:p-5">
      <template v-if="step.type === 'seeding_link'">
        <SegTabs
          v-model="source"
          label="Vào bài nào"
          :tabs="[
            { id: 'fixed', label: 'Dán link bài' },
            { id: 'from_batch_post', label: 'Bài vừa đăng ở việc trước' },
          ]"
        />
        <div v-if="source === 'fixed'" class="space-y-2">
          <input
            v-model="c.seedingLinkUrl"
            type="url"
            class="field"
            placeholder="Dán link bài viết, Story hoặc link nhóm"
            aria-label="Link bài viết"
          />
          <p
            v-if="info"
            class="px-1 text-[13px]"
            :class="info.ok ? 'text-slate-400' : 'text-[#ffb4a8]'"
          >
            {{ info.label }}
          </p>
          <input
            v-if="info?.isPrivate"
            v-model="c.seedingInviteLink"
            type="url"
            class="field"
            placeholder="Link mời vào nhóm, cho nick chưa ở trong nhóm"
            aria-label="Link mời vào nhóm"
          />
        </div>
        <div v-else class="space-y-3">
          <p class="text-[13px] text-slate-400">
            Nick đăng bài xong thì các nick khác tự vào bài đó. Việc đăng bài ở trước phải để Đăng
            ngay.
          </p>
          <label class="block">
            <span class="mb-1.5 block text-[13px] text-slate-400">Lấy bài của việc nào</span>
            <select
              :value="c.seedingSourceStepId || ''"
              class="field"
              @change="c.seedingSourceStepId = val($event)"
            >
              <option value="">Bài mới đăng gần nhất</option>
              <option v-for="p in postsBefore" :key="p.id" :value="p.id">{{ p.label }}</option>
            </select>
          </label>
          <div class="grid gap-3 sm:grid-cols-2">
            <label>
              <span class="mb-1.5 block text-[13px] text-slate-400">Chờ bài tối đa (phút)</span>
              <input
                v-model.number="c.seedingWaitForSourceMaxMin"
                type="number"
                min="2"
                max="240"
                placeholder="30"
                class="field"
              />
            </label>
            <label>
              <span class="mb-1.5 block text-[13px] text-slate-400">Link mời, nếu là nhóm kín</span>
              <input
                v-model="c.seedingInviteLink"
                type="url"
                class="field"
                placeholder="https://t.me/+"
              />
            </label>
          </div>
        </div>
        <SegTabs
          v-model="action"
          label="Làm gì"
          :tabs="[
            { id: 'both', label: 'Cả hai' },
            { id: 'react', label: 'Chỉ thả tim' },
            { id: 'comment', label: 'Chỉ bình luận' },
          ]"
        />
        <div v-if="action !== 'comment'" class="space-y-2.5">
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="e in EMOJIS"
              :key="e"
              type="button"
              class="flex h-9 w-10 cursor-pointer items-center justify-center rounded-full text-lg"
              :class="
                emojis.includes(e)
                  ? 'bg-(--chat-own) ring-1 ring-(--chat-tick) ring-inset'
                  : 'bg-white/5 opacity-70 hover:opacity-100'
              "
              :aria-pressed="emojis.includes(e)"
              :aria-label="`Thả ${e}`"
              @click="flipEmoji(e)"
            >
              {{ e }}
            </button>
          </div>
          <select
            :value="c.seedingReactionStrategy || 'random'"
            class="field"
            aria-label="Chia cảm xúc"
            @change="c.seedingReactionStrategy = val($event) as SeedingReactionStrategy"
          >
            <option value="random">Mỗi nick một cái ngẫu nhiên</option>
            <option value="round_robin">Các nick thả lần lượt từng cái</option>
            <option value="fixed">Nick nào cũng thả cái đầu tiên</option>
          </select>
        </div>
        <div v-if="action !== 'react'" class="space-y-2.5">
          <label class="block">
            <span class="mb-1.5 block text-[13px] text-slate-400"
              >Các câu bình luận, mỗi dòng một câu</span
            >
            <textarea
              v-model="said"
              data-spin="many"
              data-spin-html
              data-spin-line
              rows="5"
              class="field resize-y leading-relaxed"
              placeholder="Mỗi dòng một câu"
              @input="c.seedingComments = lines(said)"
            />
          </label>
          <select
            :value="c.seedingCommentStrategy || 'unique_round_robin'"
            class="field"
            aria-label="Chia câu"
            @change="c.seedingCommentStrategy = val($event) as SeedingCommentStrategy"
          >
            <option value="unique_round_robin">Mỗi nick một câu khác nhau</option>
            <option value="random">Chọn câu ngẫu nhiên</option>
          </select>
        </div>
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-3">
            <span>Chưa ở trong nhóm thì tự vào</span>
            <SwitchToggle
              :model-value="Boolean(c.seedingAutoJoin)"
              label="Chưa ở trong nhóm thì tự vào"
              @update:model-value="c.seedingAutoJoin = $event"
            />
          </div>
          <div class="flex items-center justify-between gap-3">
            <span>Hiện "đang nhập" vài giây trước khi gửi</span>
            <SwitchToggle
              :model-value="Boolean(c.seedingSimulateTyping)"
              label="Hiện đang nhập trước khi gửi"
              @update:model-value="c.seedingSimulateTyping = $event"
            />
          </div>
        </div>
      </template>

      <template v-else-if="step.type === 'wait'">
        <SegTabs
          v-model="rest"
          label="Nghỉ kiểu nào"
          :tabs="[
            { id: 'fixed', label: 'Số phút' },
            { id: 'range', label: 'Ngẫu nhiên' },
            { id: 'clock', label: 'Tới giờ' },
          ]"
        />
        <label v-if="rest === 'fixed'" class="block">
          <span class="mb-1.5 block text-[13px] text-slate-400">Nghỉ bao nhiêu phút</span>
          <input v-model.number="c.waitMinutes" type="number" min="1" class="field" />
        </label>
        <div v-else-if="rest === 'range'" class="grid grid-cols-2 gap-3">
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Ít nhất (phút)</span>
            <input v-model.number="c.waitMinMinutes" type="number" min="1" class="field" />
          </label>
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Nhiều nhất (phút)</span>
            <input v-model.number="c.waitMaxMinutes" type="number" min="1" class="field" />
          </label>
        </div>
        <div v-else class="flex items-center gap-3">
          <span>Chờ tới</span>
          <TimeInput24
            :model-value="c.waitUntilTime || '09:00'"
            @update:model-value="c.waitUntilTime = $event"
          />
          <span class="text-slate-400">giờ Việt Nam</span>
        </div>
      </template>

      <template v-else-if="step.type === 'warm_up'">
        <div class="grid grid-cols-2 gap-3">
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Đọc mấy cuộc trò chuyện</span>
            <input
              v-model.number="c.warmUpReadDialogsCount"
              type="number"
              min="0"
              max="10"
              class="field"
            />
          </label>
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Xem mấy Story</span>
            <input
              v-model.number="c.warmUpViewStoriesCount"
              type="number"
              min="0"
              max="10"
              class="field"
            />
          </label>
        </div>
        <div class="flex items-center justify-between gap-3">
          <span>Thả tim một, hai Story</span>
          <SwitchToggle
            :model-value="Boolean(c.warmUpReactStories)"
            label="Thả tim một, hai Story"
            @update:model-value="c.warmUpReactStories = $event"
          />
        </div>
      </template>

      <template v-else-if="step.type === 'health_check'">
        <div class="flex items-center justify-between gap-3">
          <span>Nick bị Telegram hạn chế thì dừng chuỗi việc của nick đó</span>
          <SwitchToggle
            :model-value="c.autoPauseOnRestrict !== false"
            label="Nick bị hạn chế thì tự dừng"
            @update:model-value="c.autoPauseOnRestrict = $event"
          />
        </div>
        <p class="text-[13px] text-slate-400">
          Lúc kiểm tra app cũng xem lại nick có Premium hay không.
        </p>
      </template>

      <template v-else-if="step.type === 'update_profile'">
        <p class="text-[13px] text-slate-400">Ô nào để trống thì giữ như cũ.</p>
        <div class="flex items-center gap-3.5">
          <span
            class="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#0e1621]"
          >
            <Loader2 v-if="busy" class="h-5 w-5 animate-spin" />
            <img v-else-if="face" :src="face" class="h-full w-full object-cover" alt="" />
            <ImagePlus v-else class="h-5 w-5 text-slate-500" />
          </span>
          <div class="flex flex-wrap gap-1.5">
            <label class="chip cursor-pointer">
              {{ c.avatarMedia ? 'Đổi ảnh' : 'Chọn ảnh đại diện' }}
              <input
                type="file"
                accept="image/*"
                class="sr-only"
                aria-label="Chọn ảnh đại diện"
                @change="onFace"
              />
            </label>
            <button v-if="face" type="button" class="chip" @click="editing = true">Sửa ảnh</button>
            <button v-if="c.avatarMedia" type="button" class="chip" @click="c.avatarMedia = null">
              Bỏ ảnh
            </button>
          </div>
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Tên</span>
            <input v-model="c.firstName" type="text" class="field" />
          </label>
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Họ</span>
            <input v-model="c.lastName" type="text" class="field" />
          </label>
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Tên người dùng</span>
            <input v-model="c.username" type="text" class="field" placeholder="@" />
          </label>
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Giới thiệu</span>
            <input v-model="c.bio" type="text" class="field" />
          </label>
        </div>
        <p class="text-[13px] text-slate-400">
          Viết {câu này|câu kia} thì mỗi nick chọn một cách khác nhau.
        </p>
      </template>

      <label v-else class="block">
        <span class="mb-1.5 block text-[13px] text-slate-400"
          >Các việc cần làm, mỗi dòng một việc. Lúc chạy sẽ có ô để đánh dấu.</span
        >
        <textarea
          v-model="todo"
          rows="6"
          class="field resize-y leading-relaxed"
          placeholder="Mỗi dòng một việc"
          @input="c.sopChecklist = lines(todo)"
        />
      </label>
    </div>
    <ImageEditModal
      :open="editing"
      :image-url="face"
      :file-name="c.avatarMedia?.originalName || 'anh.jpg'"
      @close="editing = false"
      @save="setFace"
    />
  </div>
</template>
