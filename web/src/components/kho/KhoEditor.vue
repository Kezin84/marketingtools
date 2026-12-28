<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { Loader2 } from 'lucide-vue-next';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import VoiceBubble from '@/components/telegram/VoiceBubble.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useConfirmStore } from '@/stores/confirm';
import { useKhoStore, type KhoDraft } from '@/stores/kho';
import { useToastStore } from '@/stores/toast';
import { CRM_PLATFORM_NAMES } from '@/utils/crmTarget';
import { filesText, KHO_PLATFORMS, SHARED, SHARED_NAME, useKhoNicks } from '@/utils/kho';
import { extractPlainText } from '@/utils/telegramFormat';

/** Thêm hoặc sửa một mục trong Kho nội dung. */
const kho = useKhoStore();
const draft = kho.draft as KhoDraft;
const auth = useAuthStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const nicks = useKhoNicks();

const groups = computed(() =>
  KHO_PLATFORMS.map((platform) => ({
    platform,
    name: CRM_PLATFORM_NAMES[platform],
    list: nicks.value.filter((n) => n.platform === platform),
  })).filter((g) => g.list.length)
);
/** Nick của mục này không còn trong danh sách */
const lost = computed(
  () => draft.accountId !== SHARED && !nicks.value.some((n) => n.key === draft.accountId)
);

// Tệp của tin nhắn: lấy về trong lúc người dùng đặt tên
const waiting = ref(draft.load.length);
const problems = ref<string[]>([]);
let gone = false;
onBeforeUnmount(() => (gone = true));
void Promise.all(
  draft.load.map((get) =>
    get()
      .catch((err: Error) => void problems.value.push(err.message))
      .finally(() => waiting.value--)
  )
).then((files) => {
  if (gone) return;
  draft.attachments = [...draft.attachments, ...files.filter((f) => f !== undefined)];
});

const voice = computed(() => draft.attachments[0]?.voice);
const text = computed(() => extractPlainText(draft.content).trim());
/** Vài tệp mà không có chữ: thường là bộ ảnh, để riêng thì lúc chat chọn được từng tấm */
const canSplit = computed(
  () =>
    !draft.id &&
    !voice.value &&
    !text.value &&
    !draft.shortcut.trim() &&
    draft.attachments.length > 1
);
const split = ref(true);

const shortName = (name: string): string => {
  const plain = name.replace(/\.\w{1,5}$/, '').slice(0, 60);
  return plain === 'anh' ? 'Ảnh' : plain === 'video' ? 'Video' : plain;
};
const autoTitle = computed(() => {
  const first = text.value.split('\n')[0].trim();
  if (first) return first.length > 40 ? `${first.slice(0, 40).trimEnd()}…` : first;
  if (voice.value) return 'Ghi âm';
  return draft.attachments.length === 1
    ? shortName(draft.attachments[0].originalName)
    : filesText(draft.attachments);
});
const clash = computed(() => {
  const short = draft.shortcut.replace(/^\/+/, '').trim().toLowerCase();
  if (!short) return '';
  const same = [...kho.itemsOf(draft.accountId), ...kho.itemsOf(SHARED)].find(
    (i) => i.shortcut === short && i.id !== draft.id
  );
  return same ? `/${short} đã dùng cho "${same.title}", lúc gõ sẽ hiện cả hai` : '';
});

const styled = computed(() => /<(?!br|\/)\w/.test(draft.content));
const forTelegram = computed(
  () => nicks.value.find((n) => n.key === draft.accountId)?.platform === 'telegram'
);

const empty = computed(() => !text.value && !draft.attachments.length);
const saving = ref(false);
const note = computed(() => {
  if (waiting.value) return 'Đang lấy tệp của tin nhắn';
  return empty.value ? 'Chưa có chữ hoặc tệp nào' : '';
});

/** Ô soạn tự viết lại khoảng trắng và ký tự đặc biệt lúc mở, nên so phần chữ và số thẻ định dạng */
const state = (): string =>
  JSON.stringify([
    draft.title,
    draft.shortcut,
    draft.accountId,
    text.value.replace(/\s+/g, ' '),
    draft.content.match(/<(?!br|\/)\w/g)?.length || 0,
    draft.attachments.map((a) => a.id),
  ]);
const before = state();
async function close(): Promise<void> {
  if (saving.value) return;
  const worth =
    before !== state() && !(empty.value && !draft.title.trim() && !draft.shortcut.trim());
  if (
    worth &&
    !(await confirm.ask({
      title: 'Bỏ phần đang soạn?',
      message: 'Mục này chưa lưu vào kho.',
      confirmText: 'Bỏ',
      variant: 'warning',
    }))
  )
    return;
  kho.draft = null;
}

async function save(): Promise<void> {
  if (note.value || saving.value) return;
  saving.value = true;
  const data = {
    accountId: draft.accountId,
    shortcut: draft.shortcut,
    content: text.value ? draft.content : '',
  };
  try {
    let done = true;
    if (canSplit.value && split.value) {
      const all = await Promise.all(
        draft.attachments.map((a) =>
          kho.save({ ...data, title: shortName(a.originalName), attachments: [a] })
        )
      );
      done = all.every(Boolean);
    } else {
      done = await kho.save(
        { ...data, title: draft.title.trim() || autoTitle.value, attachments: draft.attachments },
        draft.id || undefined
      );
    }
    kho.saved(done, 'Đã lưu vào kho');
    kho.draft = null;
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <PageDialog
    :title="draft.id ? 'Sửa mục trong kho' : 'Thêm vào kho'"
    sub="Dùng để gửi nhanh lúc chat"
    wide
    @close="close"
  >
    <form id="kho-form" class="space-y-3.5" @submit.prevent="save">
      <label class="block text-[13px] text-[#93a3b4]">
        Để ở kho nào
        <select v-model="draft.accountId" class="field mt-1.5">
          <option :value="SHARED">{{ SHARED_NAME }}</option>
          <option v-if="lost" :value="draft.accountId">Nick đã gỡ</option>
          <optgroup v-for="g in groups" :key="g.platform" :label="g.name">
            <option v-for="n in g.list" :key="n.key" :value="n.key">{{ n.name }}</option>
          </optgroup>
        </select>
      </label>
      <div v-if="!(canSplit && split)" class="grid gap-3.5 sm:grid-cols-2">
        <label class="text-[13px] text-[#93a3b4]">
          Tên cho dễ tìm
          <input
            v-model="draft.title"
            type="text"
            :placeholder="autoTitle || 'Số tài khoản'"
            class="field mt-1.5"
          />
        </label>
        <label v-if="!voice" class="text-[13px] text-[#93a3b4]">
          Chữ gõ tắt, không bắt buộc
          <span class="relative mt-1.5 block">
            <span class="absolute inset-y-0 left-3.5 flex items-center text-(--chat-tick)">/</span>
            <input v-model="draft.shortcut" type="text" placeholder="stk" class="field pl-6!" />
          </span>
        </label>
      </div>
      <p v-if="clash" class="text-[13px] text-amber-200">{{ clash }}</p>

      <p v-for="p in problems" :key="p" class="rounded-xl bg-rose-500/12 px-3 py-2 text-rose-200">
        {{ p }}
      </p>
      <p v-if="waiting" class="flex items-center gap-2 text-[#93a3b4]">
        <Loader2 class="h-4 w-4 animate-spin" /> Đang lấy tệp của tin nhắn
      </p>
      <div v-if="voice" class="flex justify-center rounded-xl bg-[#0e1621] px-3 py-3">
        <VoiceBubble
          :src="buildUploadedMediaUrl(draft.attachments[0].filename, auth.idToken || '')"
          :duration="voice.ms / 1000"
          :wave="voice.wave"
        />
      </div>
      <TelegramEditor
        v-else
        v-model="draft.content"
        v-model:attachments="draft.attachments"
        spin="one"
        bar
        no-tokens
        placeholder="Nội dung để gửi cho khách"
      />
      <p v-if="styled && !forTelegram" class="text-[13px] text-[#93a3b4]">
        Chữ đậm, nghiêng, gạch chân chỉ giữ được khi gửi trên Telegram.
      </p>
      <label v-if="canSplit" class="flex cursor-pointer items-center gap-2.5 text-[13.5px]">
        <input v-model="split" type="checkbox" class="h-4 w-4 accent-(--chat-main)" />
        Lưu thành {{ draft.attachments.length }} mục riêng, lúc chat chọn được từng cái
      </label>
    </form>
    <template #foot>
      <div class="flex items-center gap-3">
        <p class="min-w-0 flex-1 text-[13px] text-[#93a3b4]">{{ note }}</p>
        <button
          type="submit"
          form="kho-form"
          class="pbtn is-main"
          :disabled="Boolean(note) || saving"
        >
          <Loader2 v-if="saving" class="h-4 w-4 animate-spin" /> Lưu vào kho
        </button>
      </div>
    </template>
  </PageDialog>
</template>
