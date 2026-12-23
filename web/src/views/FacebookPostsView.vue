<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ExternalLink, RefreshCw, X } from 'lucide-vue-next';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import FacebookPostComposer from '@/components/facebook/FacebookPostComposer.vue';
import FacebookPostList from '@/components/facebook/FacebookPostList.vue';
import PageNickPicker from '@/components/facebook/PageNickPicker.vue';
import PageNickRail from '@/components/facebook/PageNickRail.vue';
import PostPreview from '@/components/facebook/PostPreview.vue';
import PersonalPosts from '@/components/facebook/PersonalPosts.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useFacebookPostsStore, type PostKind } from '@/stores/facebookPosts';
import { useLayoutStore } from '@/stores/layout';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalPostsStore } from '@/stores/personalPosts';
import { useToastStore } from '@/stores/toast';
import type { RailNick } from '@/utils/facebookRail';
import { activeMentions } from '@/utils/postExtras';
import { formatDateTimeVN } from '@/utils/time';

const NOTICE_KEY = 'telehub_facebook_live_notice_closed';

const fb = useFacebookStore();
const store = useFacebookPostsStore();
const personal = useFacebookPersonalStore();
const personalPosts = usePersonalPostsStore();
const messenger = useMessengerStore();
const toast = useToastStore();
const layoutStore = useLayoutStore();
const route = useRoute();
const router = useRouter();

const railNicks = computed<RailNick[]>(() =>
  store.nicks.map((a) => {
    const mine = personalPosts.posts.filter((p) => p.accountId === a.id);
    const scheduled = mine.filter((p) => p.state === 'scheduled').length;
    const bad = a.status !== 'live';
    return {
      id: a.id,
      name: messenger.nickName(a.id),
      count: mine.filter((p) => p.state === 'due').length,
      label: bad ? 'Cần kiểm tra lại' : scheduled ? `${scheduled} bài đã hẹn` : 'Chưa hẹn bài',
      bad,
    };
  })
);
const pageErrors = computed(() => ({
  ...store.lists.published.errors,
  ...store.lists.scheduled.errors,
}));

// Bấm thông báo thì mở đúng nick và đúng bài
watch(
  () => route.query.nick,
  async (id) => {
    if (typeof id !== 'string') return;
    await personalPosts.load();
    if (route.query.nick !== id) return;
    const post = personalPosts.posts.find((p) => p.id === id);
    if (post) {
      store.setScope(`nick:${post.accountId}`);
      personalPosts.openId = id;
    } else if (personalPosts.loadState === 'ready') {
      toast.info('Bài này không còn trong danh sách.');
    } else {
      toast.error(personalPosts.loadError || 'Chưa tải được bài đăng');
    }
    void router.replace({ path: route.path });
  },
  { immediate: true }
);

onMounted(() => {
  personalPosts.setViewing(true);
  void personal.load(personal.loadState === 'ready');
});
onBeforeUnmount(() => personalPosts.setViewing(false));

type Tab = 'compose' | 'preview' | PostKind;
const tab = ref<Tab>('compose');
const noticeClosed = ref(localStorage.getItem(NOTICE_KEY) === '1');

const tabs = computed<Array<{ id: Tab; label: string }>>(() => [
  ...(layoutStore.isDesktop ? [] : [{ id: 'compose' as const, label: 'Soạn bài' }]),
  { id: 'preview', label: 'Xem trước' },
  { id: 'published', label: 'Đã đăng' },
  { id: 'scheduled', label: 'Đã hẹn giờ' },
]);
const writing = computed(() => Boolean(store.draft.text.trim() || store.draft.files.length));
/** Máy tính luôn thấy ô soạn, nên cột bên phải là bản xem trước, chưa soạn gì thì là bài đã đăng */
const shown = computed<Tab>(() => {
  if (!layoutStore.isDesktop || tab.value !== 'compose') return tab.value;
  return writing.value ? 'preview' : 'published';
});
const list = computed<PostKind | ''>(() =>
  shown.value === 'published' || shown.value === 'scheduled' ? shown.value : ''
);
// Đăng xong thì từ bản xem trước chuyển sang bài vừa lên
watch(writing, (on) => {
  if (!on && tab.value === 'preview' && store.progress.length) tab.value = 'compose';
});
const targets = computed(() => fb.enabledPages.filter((p) => store.draft.pageIds.includes(p.id)));
const previewPage = computed(() => targets.value[0] || fb.enabledPages[0]);
const previewWhen = computed(() => {
  const at = store.draft.scheduleOn && store.draft.scheduleAt;
  return at ? formatDateTimeVN(new Date(at).getTime()) : 'Vừa xong';
});

function closeNotice(): void {
  noticeClosed.value = true;
  localStorage.setItem(NOTICE_KEY, '1');
}
</script>

<template>
  <div class="flex h-full w-full overflow-hidden bg-slate-950 text-sm text-slate-200">
    <PageNickRail
      :scope="store.scope"
      :total="0"
      :counts="{}"
      count-title="Bài chờ mình đăng"
      :errors="pageErrors"
      :nicks="railNicks"
      @select="store.setScope"
    />
    <div class="flex min-w-0 flex-1 flex-col">
      <PageNickPicker
        v-if="fb.enabledPages.length || railNicks.length"
        class="mx-3 mt-3 shrink-0 lg:mx-5"
        :scope="store.scope"
        :total="0"
        :counts="{}"
        :nicks="railNicks"
        @select="store.setScope"
      />
      <div v-if="store.nickId" class="min-h-0 flex-1 overflow-y-auto p-3 lg:p-5">
        <PersonalPosts :account-id="store.nickId" />
      </div>
      <div v-else class="min-h-0 flex-1">
        <FacebookGate need="post">
          <div class="h-full overflow-y-auto bg-slate-950 p-3 text-sm text-slate-200 lg:p-5">
            <div class="mx-auto max-w-6xl space-y-3">
              <h1 class="text-lg font-bold text-white">Đăng bài</h1>
              <div
                v-if="!noticeClosed"
                class="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100"
              >
                <div class="min-w-0 flex-1">
                  <p class="font-semibold">Khách có thể chưa thấy bài đăng từ đây</p>
                  <p class="mt-0.5">
                    Khi app Facebook còn ở chế độ Phát triển, chỉ người có vai trò trong app thấy bài. Bật
                    app sang Trực tiếp (Live) thì ai cũng thấy.
                  </p>
                  <a
                    :href="`https://developers.facebook.com/apps/${encodeURIComponent(fb.status?.appId || '')}/`"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="mt-1.5 inline-flex items-center gap-1.5 font-semibold underline"
                  >
                    Mở app trên Facebook<ExternalLink class="h-3.5 w-3.5" />
                  </a>
                </div>
                <button
                  type="button"
                  class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-amber-500/20"
                  aria-label="Đóng lưu ý"
                  title="Đã bật Live, không nhắc nữa"
                  @click="closeNotice"
                >
                  <X class="h-4 w-4" />
                </button>
              </div>

              <div class="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
                <FacebookPostComposer
                  v-if="layoutStore.isDesktop"
                  class="lg:sticky lg:top-0"
                />
                <div class="min-w-0 space-y-3">
                  <div class="flex items-center gap-2">
                    <div
                      class="grid min-w-0 flex-1 gap-1 rounded-xl bg-slate-900 p-1 text-xs font-semibold"
                      :class="layoutStore.isDesktop ? 'grid-cols-3' : 'grid-cols-4'"
                    >
                      <button
                        v-for="t in tabs"
                        :key="t.id"
                        type="button"
                        class="rounded-lg py-2 transition"
                        :class="
                          shown === t.id
                            ? 'bg-slate-700 text-white shadow'
                            : 'text-slate-400 hover:text-slate-200'
                        "
                        :aria-pressed="shown === t.id"
                        @click="tab = t.id"
                      >
                        {{ t.label }}
                      </button>
                    </div>
                    <button
                      v-if="list"
                      type="button"
                      class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-700 text-slate-300 transition hover:bg-slate-800"
                      title="Tải lại"
                      aria-label="Tải lại bài đăng"
                      @click="store.load(list)"
                    >
                      <RefreshCw
                        class="h-4 w-4"
                        :class="store.lists[list].loading ? 'animate-spin' : ''"
                      />
                    </button>
                  </div>
                  <FacebookPostComposer v-if="shown === 'compose'" />
                  <div v-else-if="shown === 'preview'" class="space-y-2">
                    <PostPreview
                      v-if="previewPage"
                      :name="previewPage.name"
                      :page-id="previewPage.id"
                      :text="store.draft.text"
                      :files="store.draft.files"
                      :extras="{
                        ...store.draft.extras,
                        tags: activeMentions(store.draft.text, store.draft.extras.tags),
                      }"
                      :when="previewWhen"
                      :first-comment="store.draft.scheduleOn ? '' : store.draft.firstComment"
                    />
                    <p class="text-center text-xs text-slate-400">
                      <template v-if="targets.length > 1">
                        {{ targets.length - 1 }} Trang khác cũng đăng y vậy.
                      </template>
                      Trên điện thoại Facebook có thể cắt ảnh hơi khác.
                    </p>
                  </div>
                  <FacebookPostList v-else-if="list" :kind="list" />
                </div>
              </div>
            </div>
          </div>
        </FacebookGate>
      </div>
    </div>
  </div>
</template>
