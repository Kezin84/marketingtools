<script setup lang="ts">
import { computed, watch } from 'vue';
import { Bell, Bot, CalendarClock, Clock, Loader2, Send } from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import PostInput from '@/components/facebook/posts/PostInput.vue';
import PostPreview from '@/components/facebook/PostPreview.vue';
import ChatStage from '@/components/page/ChatStage.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import PageHead from '@/components/page/PageHead.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalPostsStore } from '@/stores/personalPosts';
import { useToastStore } from '@/stores/toast';
import type { PersonalPost } from '@/utils/facebookApi';
import { formatDateTimeVN, toLocalDateTimeInput } from '@/utils/time';

/** Soạn bài lên tường một nick cá nhân */
const props = defineProps<{ accountId: string }>();
const emit = defineEmits<{ created: [post: PersonalPost]; back: [] }>();

const RISK_KEY = 'telehub_personal_autopost_ok';
const AUDIENCES: Array<{ id: PersonalPost['audience']; label: string }> = [
  { id: 'SELF', label: 'Chỉ mình tôi' },
  { id: 'FRIENDS', label: 'Bạn bè' },
  { id: 'EVERYONE', label: 'Công khai' },
];

const store = usePersonalPostsStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const confirm = useConfirmStore();
const toast = useToastStore();

const draft = computed(() => store.draft);
const account = computed(() => personal.accounts.find((a) => a.id === props.accountId));
const auto = computed(() => draft.value.mode === 'auto');
const filled = computed(() => Boolean(draft.value.text.trim() || draft.value.files.length));
const audience = computed(() => AUDIENCES.find((a) => a.id === draft.value.audience)!.label);
const scheduleMs = computed(() =>
  draft.value.scheduleAt ? new Date(draft.value.scheduleAt).getTime() : 0
);

// Bạn của nick này không gắn được bằng nick khác
watch(
  () => props.accountId,
  (id) => {
    if (store.tagsFor && store.tagsFor !== id) draft.value.extras.tags = [];
    store.tagsFor = id;
  },
  { immediate: true }
);

const missing = computed(() => {
  if (!filled.value) return 'Viết nội dung hoặc thêm ảnh.';
  if (!account.value) return 'Nick này không còn trong SUPER SONAI.';
  if (auto.value && !account.value.hasCookie)
    return 'Nick này chưa có cookie nên không tự đăng được.';
  if (auto.value && draft.value.files.some((f) => f.mimeType.startsWith('video/')))
    return 'Tự đăng chỉ kèm được ảnh. Bài có video hãy chọn "Nhắc tôi đăng".';
  if (auto.value && draft.value.extras.feeling)
    return 'Tự đăng chưa gắn được cảm xúc. Bỏ cảm xúc ra trước.';
  if (draft.value.scheduleOn && !scheduleMs.value) return 'Chọn ngày và giờ đăng.';
  if (draft.value.scheduleOn && scheduleMs.value < Date.now()) return 'Giờ hẹn đã qua.';
  return '';
});
const goText = computed(() => {
  if (auto.value) return draft.value.scheduleOn ? 'Hẹn giờ tự đăng' : 'Tự đăng ngay';
  return draft.value.scheduleOn ? 'Hẹn giờ nhắc' : 'Xong, sang Facebook đăng';
});
const about = computed(() =>
  auto.value
    ? 'Điện thoại tự đăng bằng nick này, Facebook có thể khoá nick. Tối đa 5 bài trong 24 giờ, cách nhau ít nhất 30 phút.'
    : draft.value.scheduleOn
      ? 'Tới giờ điện thoại báo, mình bấm Đăng trên Facebook. Điện thoại phải đang bật.'
      : 'Soạn ở đây rồi mình tự bấm Đăng trên Facebook. An toàn cho nick.'
);

function setSchedule(on: boolean): void {
  draft.value.scheduleOn = on;
  if (on && !draft.value.scheduleAt) {
    draft.value.scheduleAt = toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000));
  }
}
async function submit(): Promise<void> {
  if (missing.value || !account.value) return;
  const { id } = account.value;
  const accepted = (localStorage.getItem(RISK_KEY) || '').split(',');
  if (auto.value && !accepted.includes(id)) {
    const ok = await confirm.ask({
      title: `Tự đăng bằng nick ${messenger.nickName(id)}?`,
      message:
        'Facebook không cho phép công cụ tự đăng lên nick cá nhân. Nick có thể bị khoá, và mất luôn tin nhắn cùng quyền trên các Trang của nick đó.',
      detail: 'Lần đầu nên đăng thử một bài chữ ở chế độ Chỉ mình tôi.',
      confirmText: 'Tôi hiểu, cứ đăng',
      variant: 'danger',
    });
    if (!ok) return;
    localStorage.setItem(RISK_KEY, [...accepted, id].filter(Boolean).join(','));
  }
  const scheduled = draft.value.scheduleOn;
  const post = await store.submit(id);
  if (!post) return;
  if (scheduled) toast.success('Đã hẹn giờ');
  emit('created', post);
}
</script>

<template>
  <PageHead
    back
    title="Bài mới"
    :sub="`Lên tường ${messenger.nickName(accountId)}`"
    @back="emit('back')"
  >
    <template #lead><MessengerNickAvatar :id="accountId" size="rail" /></template>
  </PageHead>
  <ChatStage :note="filled ? 'Bài sẽ hiện trên Facebook như thế này' : ''">
    <p v-if="!filled" class="m-auto max-w-xs text-center text-sm text-slate-400">
      Gõ bài hoặc thêm ảnh ở ô bên dưới, bài sẽ hiện ở đây.
    </p>
    <PostPreview
      v-else
      :name="messenger.nickName(accountId)"
      :account-id="accountId"
      :text="draft.text"
      :files="draft.files"
      :extras="draft.extras"
      :when="draft.scheduleOn && scheduleMs ? formatDateTimeVN(scheduleMs) : 'Vừa xong'"
      :audience="auto ? draft.audience : 'FRIENDS'"
    />
  </ChatStage>
  <footer class="shrink-0 space-y-2.5 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4">
    <fieldset :disabled="store.sending" class="space-y-2.5 disabled:opacity-60">
      <PostInput
        v-model="draft.text"
        v-model:files="draft.files"
        v-model:extras="draft.extras"
        v-model:uploading="store.uploading"
        :account-id="accountId"
        :feeling-blocked="
          auto
            ? 'Tự đăng chưa gắn được cảm xúc. Chọn &quot;Nhắc tôi đăng&quot; thì SUPER SONAI ghi lại để mình tự chọn trên Facebook.'
            : ''
        "
        @add="store.addFiles"
      />
      <DateTimeInput24 v-if="draft.scheduleOn" v-model="draft.scheduleAt" class="field lg:!w-72" />
    </fieldset>
    <div class="flex items-center gap-1.5 max-lg:flex-wrap">
      <div class="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto max-lg:w-full">
        <button
          type="button"
          class="chip"
          :class="auto ? '' : 'is-on'"
          :aria-pressed="!auto"
          @click="draft.mode = 'remind'"
        >
          <Bell class="h-3.5 w-3.5" /> Nhắc tôi đăng
        </button>
        <button
          type="button"
          class="chip"
          :class="auto ? 'is-on' : ''"
          :aria-pressed="auto"
          @click="draft.mode = 'auto'"
        >
          <Bot class="h-3.5 w-3.5" /> Tự đăng
        </button>
        <button
          type="button"
          class="chip"
          :class="draft.scheduleOn ? 'is-on' : ''"
          :aria-pressed="draft.scheduleOn"
          @click="setSchedule(!draft.scheduleOn)"
        >
          <Clock class="h-3.5 w-3.5" /> Hẹn giờ
        </button>
        <ChipPop v-if="auto" v-slot="{ close }" :label="audience" title="Ai xem được bài">
          <p class="mb-2 font-semibold text-white">Ai xem được bài</p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="a in AUDIENCES"
              :key="a.id"
              type="button"
              class="chip"
              :class="draft.audience === a.id ? 'is-on' : ''"
              @click="((draft.audience = a.id), close())"
            >
              {{ a.label }}
            </button>
          </div>
        </ChipPop>
      </div>
      <button
        type="button"
        class="pbtn is-main max-lg:mt-1 max-lg:w-full lg:ml-auto"
        :disabled="Boolean(missing) || store.sending || store.uploading"
        @click="submit"
      >
        <Loader2 v-if="store.sending" class="h-4 w-4 animate-spin" />
        <CalendarClock v-else-if="draft.scheduleOn" class="h-4 w-4" />
        <Send v-else class="h-4 w-4" />
        {{ goText }}
      </button>
    </div>
    <p class="!mt-1.5 text-xs" :class="filled && missing ? 'text-[#ffc857]' : 'text-[#93a3b4]'">
      {{ (filled && missing) || about }}
    </p>
  </footer>
</template>
