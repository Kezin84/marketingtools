<script setup lang="ts">
import { computed, ref } from 'vue';
import { Copy, Eye, ListOrdered, Plus, Shuffle, Trash2 } from 'lucide-vue-next';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import BulkStep from '@/components/outreach/BulkStep.vue';
import BulkTools from '@/components/outreach/BulkTools.vue';
import PickDialog from '@/components/page/PickDialog.vue';
import PlainBar from '@/components/page/PlainBar.vue';
import { useKhoStore } from '@/stores/kho';
import { useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import {
  isFilled,
  makeVariant,
  MANY,
  MAX_VARIANTS,
  otherForms,
  type BulkForm,
  type BulkNick,
} from '@/utils/bulkForm';
import type { CrmPlatform } from '@/utils/crmTarget';
import { filesText, khoKey, khoText, isVoice, SHARED } from '@/utils/kho';
import type { MoreItem } from '@/utils/moreMenu';
import { toOutreachFile } from '@/utils/outreachApi';
import { textOnlyName } from '@/utils/socialApi';
import { SPIN_EVENT } from '@/utils/spinSelection';
import { extractPlainText } from '@/utils/telegramFormat';

/** Bước 2: soạn tối đa 6 mẫu, khách nhận xoay vòng. */
const props = defineProps<{
  platform: CrmPlatform;
  account: string;
  nicks: BulkNick[];
  form: BulkForm;
  premium: boolean;
  /** Màn hẹp: có nút mở phần xem trước */
  preview: boolean;
}>();
const emit = defineEmits<{ preview: [] }>();

const kho = useKhoStore();
const schedules = useSchedulesStore();
const toast = useToastStore();
const box = ref<HTMLElement | null>(null);
const rich = ref<InstanceType<typeof TelegramEditor> | null>(null);
const plain = ref<InstanceType<typeof PlainBar> | null>(null);

const tele = computed(() => props.platform === 'telegram');
const textOnly = computed(() => Boolean(textOnlyName(props.platform)));
const current = computed(() => props.form.variants[props.form.at] || props.form.variants[0]);
const insert = (token: string): void =>
  tele.value ? rich.value?.insertToken(token) : plain.value?.insert(token);
const tokens = computed(() => [
  { token: '{ten}', label: 'Tên đầy đủ', sub: 'Nguyễn Minh Anh' },
  {
    token: '{ten_ngan}',
    label: 'Tên ngắn',
    sub: tele.value ? 'Tên khách đặt trên Telegram' : 'Anh',
  },
  ...(tele.value ? [{ token: '{username}', label: 'Tên người dùng', sub: '@minhanh' }] : []),
]);

function add(): void {
  const { form } = props;
  form.variants.push(makeVariant());
  form.at = form.variants.length - 1;
}
function remove(): void {
  const { form } = props;
  form.variants.splice(form.at, 1);
  form.at = Math.min(form.at, form.variants.length - 1);
}
function copyFrom(from: BulkForm): void {
  const { form } = props;
  form.variants = from.variants.map((v) =>
    makeVariant({ ...v, attachments: v.attachments.map((a) => ({ ...a })), files: [...v.files] })
  );
  form.random = from.random;
  form.at = 0;
}
const scopeName = (id: string): string =>
  id === MANY ? 'Tất cả nick' : props.nicks.find((n) => n.id === id)?.name || 'nick khác';
const menu = computed<MoreItem[]>(() => [
  ...(props.form.variants.length > 1
    ? [
        props.form.random
          ? {
              label: 'Gửi lần lượt từng mẫu',
              icon: ListOrdered,
              run: () => (props.form.random = false),
            }
          : {
              label: 'Chọn mẫu ngẫu nhiên',
              icon: Shuffle,
              run: () => (props.form.random = true),
            },
        { label: `Xoá mẫu ${props.form.at + 1}`, icon: Trash2, run: remove },
      ]
    : []),
  ...otherForms(props.platform, props.account)
    .slice(0, 5)
    .map(([id, from]) => ({
      label: `Chép từ ${scopeName(id)}`,
      icon: Copy,
      run: () => copyFrom(from),
    })),
]);

/** AI viết lại cả tin: bôi đen hết rồi mở bảng đổi câu có sẵn */
function rewrite(): void {
  const field = box.value?.querySelector<HTMLElement>('[data-spin]');
  if (!field) return;
  field.focus();
  if (field instanceof HTMLTextAreaElement) field.select();
  else window.getSelection()?.selectAllChildren(field);
  if (extractPlainText(tele.value ? current.value.html : current.value.text).trim().length < 2) {
    toast.info('Viết trước một câu rồi AI mới viết lại được.');
    return;
  }
  window.dispatchEvent(new Event(SPIN_EVENT));
}

// ---- Lấy từ kho ----
const picking = ref(false);
const khoItems = computed(() => {
  const ids = props.account === MANY ? props.nicks.map((n) => n.id) : [props.account];
  return [SHARED, ...ids.map((id) => khoKey(props.platform, id))]
    .flatMap((key) => kho.itemsOf(key))
    .filter((q) => !isVoice(q) && (!textOnly.value || khoText(q)));
});
const rows = computed(() => [
  ...khoItems.value.map((q) => ({
    id: `kho:${q.id}`,
    title:
      [q.shortcut && `/${q.shortcut}`, q.title].filter(Boolean).join(' ') || khoText(q) || 'Ảnh',
    sub: [khoText(q), filesText(q.attachments)].filter(Boolean).join(', '),
  })),
  ...(tele.value ? schedules.templates : []).map((t) => ({
    id: `mau:${t.id}`,
    title: t.title,
    sub: `Bài mẫu. ${extractPlainText(t.html) || filesText(t.attachments)}`,
  })),
]);
function take(id: string): void {
  picking.value = false;
  const v = current.value;
  const real = id.slice(4);
  if (id.startsWith('mau:')) {
    const t = schedules.templates.find((x) => x.id === real);
    if (!t) return;
    v.html = t.html || '';
    v.attachments = (t.attachments || []).slice(0, 10).map((a) => ({ ...a }));
    v.linkPreview = t.linkPreview !== false;
    v.silent = Boolean(t.silent);
    v.invertMedia = Boolean(t.invertMedia);
    return;
  }
  const q = khoItems.value.find((x) => x.id === real);
  if (!q) return;
  const files = (q.attachments || []).slice(0, 10);
  if (tele.value) {
    v.html = q.content || '';
    v.attachments = files.map((a) => ({ ...a }));
  } else {
    v.text = khoText(q);
    v.files = textOnly.value ? [] : files.map(toOutreachFile);
  }
}
</script>

<template>
  <BulkStep
    :n="2"
    title="Nội dung"
    :sub="
      form.variants.length > 1
        ? form.random
          ? 'Mỗi khách nhận một mẫu bất kỳ'
          : 'Khách nhận lần lượt từng mẫu'
        : ''
    "
  >
    <template #end>
      <button
        v-if="preview"
        type="button"
        class="inline-flex cursor-pointer items-center gap-1.5 text-[13px] text-(--chat-tick) hover:underline"
        @click="emit('preview')"
      >
        <Eye class="h-4 w-4" /> Xem trước
      </button>
      <span v-if="menu.length" class="-mr-2"
        ><MoreMenu :items="menu" label="Tuỳ chọn nội dung"
      /></span>
    </template>
    <div class="flex flex-wrap gap-1.5">
      <button
        v-for="(v, i) in form.variants"
        :key="v.id"
        type="button"
        class="chip"
        :class="form.at === i ? 'is-on' : ''"
        :aria-pressed="form.at === i"
        @click="form.at = i"
      >
        Mẫu {{ i + 1 }}
        <span
          v-if="!isFilled(platform, v) && form.variants.length > 1"
          class="h-1.5 w-1.5 rounded-full bg-[#ffc857]"
          title="Chưa có nội dung"
        />
      </button>
      <button v-if="form.variants.length < MAX_VARIANTS" type="button" class="chip" @click="add">
        <Plus class="h-3.5 w-3.5" /> Thêm mẫu
      </button>
    </div>
    <div ref="box">
      <TelegramEditor
        v-if="tele"
        ref="rich"
        :key="current.id"
        v-model="current.html"
        v-model:attachments="current.attachments"
        v-model:link-preview="current.linkPreview"
        v-model:silent="current.silent"
        v-model:invert-media="current.invertMedia"
        bar
        tall
        no-tokens
        :is-premium="premium"
        placeholder="Chào {ten_ngan}, bên em vừa về mẫu mới"
      >
        <BulkTools
          :tokens="tokens"
          :kho="rows.length > 0"
          @insert="insert"
          @rewrite="rewrite"
          @kho="picking = true"
        />
      </TelegramEditor>
      <PlainBar
        v-else
        ref="plain"
        :key="`p${current.id}`"
        v-model="current.text"
        v-model:files="current.files"
        tall
        label="Nội dung tin nhắn"
        placeholder="Chào {ten_ngan}, bên em vừa về mẫu mới"
        :text-only="textOnly"
      >
        <BulkTools
          :tokens="tokens"
          :kho="rows.length > 0"
          @insert="insert"
          @rewrite="rewrite"
          @kho="picking = true"
        />
      </PlainBar>
    </div>
  </BulkStep>
  <PickDialog
    v-if="picking"
    title="Lấy từ kho nội dung"
    :rows="rows"
    @close="picking = false"
    @pick="take"
  />
</template>
