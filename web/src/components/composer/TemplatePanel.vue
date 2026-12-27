<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2, Plus, Trash2 } from 'lucide-vue-next';
import SidePanel from '@/components/page/SidePanel.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type { AccountDoc, PostTemplateDoc } from '@/types';
import {
  cloneScriptPost,
  getValidDraftPosts,
  type ComposerDraftConfig,
} from '@/utils/composerDraft';
import { foldText } from '@/utils/listChips';
import { extractPlainText } from '@/utils/telegramFormat';

/** Bài mẫu: lấy ra dùng lại, hoặc cất bài đang soạn vào */
const props = defineProps<{ draft: ComposerDraftConfig; nick: AccountDoc | null }>();
defineEmits<{ close: []; load: [tpl: PostTemplateDoc, append: boolean] }>();

const accounts = useAccountsStore();
const confirmModal = useConfirmStore();
const store = useSchedulesStore();
const toast = useToastStore();
const search = ref('');
const own = ref(false);
const title = ref('');
const category = ref('Giới thiệu');
const forNick = ref(false);
const saving = ref(false);

const posts = computed(() => getValidDraftPosts(props.draft));
const shown = computed(() => {
  const q = foldText(search.value.trim());
  return store.templates.filter(
    (t) =>
      (!own.value || t.accountId === props.nick?.id) &&
      (!q ||
        foldText(
          `${t.title} ${t.category} ${extractPlainText(t.html)} ${(t.scriptPosts || [])
            .map((p) => extractPlainText(p.html))
            .join(' ')}`
        ).includes(q))
  );
});
function subOf(t: PostTemplateDoc): string {
  return [
    t.category,
    t.scriptPosts && t.scriptPosts.length > 1 ? `${t.scriptPosts.length} bài` : '',
    t.attachments?.length ? `${t.attachments.length} ảnh, video` : '',
    t.accountId ? `riêng ${accounts.getAccountById(t.accountId)?.nick || t.accountId}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

async function save(): Promise<void> {
  const first = posts.value[0];
  if (!first) return void toast.error('Hãy soạn bài trước đã.');
  if (!title.value.trim()) return void toast.error('Hãy đặt tên cho bài mẫu.');
  saving.value = true;
  try {
    await store.saveTemplate({
      title: title.value.trim(),
      category: category.value.trim() || 'Chung',
      accountId: forNick.value && props.nick ? props.nick.id : null,
      html: first.html,
      attachments: first.attachments,
      linkPreview: first.linkPreview,
      silent: first.silent,
      invertMedia: first.invertMedia,
      ...(posts.value.length > 1
        ? {
            scriptPosts: posts.value.map((p) => cloneScriptPost(p)),
            scriptRotationMode: props.draft.scriptRotationMode,
          }
        : {}),
    });
    title.value = '';
    toast.success('Đã lưu bài mẫu.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}
async function remove(t: PostTemplateDoc): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xoá bài mẫu "${t.title}"?`,
    message: 'Bài đã đăng hoặc đã hẹn không bị ảnh hưởng.',
    confirmText: 'Xoá',
    variant: 'danger',
  });
  if (ok) await store.deleteTemplate(t.id);
}
</script>

<template>
  <SidePanel title="Bài mẫu" :sub="`${store.templates.length} bài đã lưu`" @close="$emit('close')">
    <div class="space-y-3">
      <input
        v-model="search"
        type="search"
        class="field"
        placeholder="Tìm bài mẫu"
        aria-label="Tìm bài mẫu"
      />
      <div v-if="nick" class="flex gap-1.5">
        <button type="button" class="chip" :class="own ? '' : 'is-on'" @click="own = false">
          Tất cả
        </button>
        <button type="button" class="chip" :class="own ? 'is-on' : ''" @click="own = true">
          <span class="max-w-52 truncate">Riêng {{ nick.nick }}</span>
        </button>
      </div>
      <article v-for="t in shown" :key="t.id" class="rounded-xl bg-white/5 p-3.5">
        <h4 class="truncate font-semibold text-white">{{ t.title }}</h4>
        <p class="truncate text-[13px] text-slate-400">{{ subOf(t) }}</p>
        <p
          v-if="extractPlainText(t.html)"
          class="mt-1.5 line-clamp-3 text-[13px] whitespace-pre-line"
        >
          {{ extractPlainText(t.html) }}
        </p>
        <div class="mt-3 flex items-center gap-2">
          <button type="button" class="pbtn is-main" @click="$emit('load', t, false)">
            Dùng bài này
          </button>
          <button
            type="button"
            class="pbtn"
            title="Giữ bài đang soạn, thêm mẫu này thành bài tiếp theo"
            @click="$emit('load', t, true)"
          >
            <Plus class="h-4 w-4" /> Thêm vào
          </button>
          <button
            type="button"
            class="icon-btn ml-auto"
            :aria-label="`Xoá bài mẫu ${t.title}`"
            title="Xoá"
            @click="remove(t)"
          >
            <Trash2 class="h-4 w-4" />
          </button>
        </div>
      </article>
      <p v-if="!shown.length" class="py-8 text-center text-[13px] text-slate-400">
        {{ store.templates.length ? 'Không có bài nào khớp.' : 'Chưa có bài mẫu nào.' }}
      </p>
    </div>
    <template v-if="posts.length" #foot>
      <div class="space-y-2.5">
        <p class="text-sm font-semibold text-white">
          Lưu {{ posts.length > 1 ? `${posts.length} bài` : 'bài' }} đang soạn thành mẫu
        </p>
        <div class="grid grid-cols-[1fr_8.5rem] gap-2">
          <input
            v-model="title"
            type="text"
            class="field"
            placeholder="Tên bài mẫu"
            aria-label="Tên bài mẫu"
            @keydown.enter.prevent="save"
          />
          <input
            v-model="category"
            type="text"
            class="field"
            placeholder="Nhóm bài"
            aria-label="Nhóm bài"
            @keydown.enter.prevent="save"
          />
        </div>
        <div class="flex items-center gap-3">
          <template v-if="nick">
            <SwitchToggle v-model="forNick" small :label="`Chỉ dùng cho ${nick.nick}`" />
            <span class="min-w-0 flex-1 truncate text-[13px]">Chỉ dùng cho {{ nick.nick }}</span>
          </template>
          <button type="button" class="pbtn is-main ml-auto" :disabled="saving" @click="save">
            <Loader2 v-if="saving" class="h-4 w-4 animate-spin" /> Lưu
          </button>
        </div>
      </div>
    </template>
  </SidePanel>
</template>
