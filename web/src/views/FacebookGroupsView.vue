<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  Check,
  Download,
  Layers,
  Loader2,
  Minus,
  Plus,
  Settings2,
  UsersRound,
} from 'lucide-vue-next';
import GroupPanel from '@/components/facebook/groups/GroupPanel.vue';
import ImportPanel from '@/components/facebook/groups/ImportPanel.vue';
import ShareCompose from '@/components/facebook/groups/ShareCompose.vue';
import SharePostPicker from '@/components/facebook/groups/SharePostPicker.vue';
import ShareRun from '@/components/facebook/groups/ShareRun.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import NicksPanel from '@/components/page/NicksPanel.vue';
import NickTick from '@/components/page/NickTick.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageRail from '@/components/page/PageRail.vue';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useGroupShareStore, type ShareGroup } from '@/stores/groupShare';
import { useGroupShareDraftStore } from '@/stores/groupShareDraft';
import { useLayoutStore } from '@/stores/layout';
import { useChatPlatform } from '@/utils/chatPlatform';
import { timeAgo } from '@/utils/clock';
import { facebookPagePicture } from '@/utils/facebookApi';
import type { PickRow } from '@/utils/nickPicker';
import { formatDateTimeVN } from '@/utils/time';

/** Share bài vào nhiều nhóm Facebook: chọn acc, chọn nhóm, rồi đi từng nhóm một. */
const store = useGroupShareStore();
const draft = useGroupShareDraftStore();
const personal = useFacebookPersonalStore();
const chat = useChatPlatform('messenger');
const layout = useLayoutStore();

onMounted(() => {
  store.start();
  void personal.load(personal.loadState === 'ready');
});
onBeforeUnmount(() => store.stop());

/** Điện thoại: đang ở phần soạn hoặc đang share */
const pane = ref(Boolean(store.run));
watch(
  () => Boolean(store.run),
  (running) => (pane.value = running)
);
const panel = ref<'' | 'accs' | 'import' | 'posts' | 'group'>('');
const editing = ref<ShareGroup>();
function edit(g?: ShareGroup): void {
  editing.value = g;
  panel.value = 'group';
}

// ── Cột acc ──
const rows = computed<PickRow[]>(() =>
  draft.allAccs.map((a) => {
    const nick = personal.accounts.find((n) => n.id === a.id);
    const live = a.page || nick?.status === 'live';
    return {
      id: a.id,
      name: a.option.name,
      count: 0,
      live,
      off: !live,
      sub:
        draft.importing === a.id
          ? 'Đang đọc nhóm'
          : draft.groupCount(a.id)
            ? `${draft.groupCount(a.id)} nhóm`
            : 'Chưa lấy nhóm',
      src: a.page ? facebookPagePicture(a.id) : chat.nickAvatar(a.id),
      section: a.page ? 'Trang' : 'Nick cá nhân',
    };
  })
);
const top = computed(() => ({
  id: 'all',
  name: 'Mọi nhóm đã lưu',
  short: 'Mọi nhóm',
  sub: `${store.groups.length} nhóm`,
  icon: Layers,
}));
/** Dòng đầu là bỏ chọn hết acc, khi đó hiện mọi nhóm đã lưu */
const railPicked = computed({
  get: () => (draft.accs.length ? '' : 'all'),
  set: (id: string) => (id === 'all' ? draft.setAccs([]) : draft.flipAcc(id)),
});

// ── Danh sách nhóm ──
const search = ref('');
const shown = computed(() => {
  const q = search.value.trim().toLowerCase();
  return q ? draft.groups.filter((g) => g.name.toLowerCase().includes(q)) : draft.groups;
});
const allOn = computed(
  () => shown.value.length > 0 && shown.value.every((g) => draft.picked.includes(g.id))
);
/** Chỉ đụng tới các nhóm đang hiện, nhóm đã chọn mà bị ô tìm ẩn đi vẫn giữ nguyên */
function flipAll(): void {
  const ids = shown.value.map((g) => g.id);
  const others = draft.picked.filter((id) => !ids.includes(id));
  draft.picked = allOn.value ? others : [...others, ...ids];
}
function state(g: ShareGroup): { text: string; tone: 'dim' | 'wait' | 'bad' } {
  if (draft.picked.includes(g.id) && !draft.identitiesOf(g).length)
    return { text: 'Chưa chọn acc để đăng', tone: 'bad' };
  const shared = store.posts.filter((p) => store.alreadyShared(g.id, p.id)).length;
  if (shared)
    return {
      text:
        store.posts.length > 1
          ? `Đã share ${shared}/${store.posts.length} bài vào đây rồi`
          : 'Đã share bài này vào đây rồi',
      tone: 'wait',
    };
  const next = store.nextAt(g);
  if (next) return { text: `Đăng lại được từ ${formatDateTimeVN(next)}`, tone: 'wait' };
  const last = store.lastAt(g.id);
  return { text: last ? `Đăng ${timeAgo(last)}` : 'Chưa đăng lần nào', tone: 'dim' };
}
function whoText(g: ShareGroup): string {
  if (!draft.picked.includes(g.id)) return '';
  const names = draft.identitiesOf(g);
  const own = draft.custom[g.id]?.trim() ? ', lời dẫn riêng' : '';
  if (!names.length) return '';
  return `${names.length > 1 ? `${names.length} acc thay phiên` : `Bằng ${draft.optionOf(names[0]).name}`}${own}`;
}
const sub = computed(() =>
  draft.pickedGroups.length
    ? `Đã chọn ${draft.pickedGroups.length}/${draft.groups.length} nhóm`
    : `${draft.groups.length} nhóm`
);

// ── Đang share ──
const items = computed(() => store.run?.items || []);
const nameOf = (id: string): string =>
  store.groups.find((g) => g.id === id)?.name || 'Nhóm đã xoá khỏi danh sách';
const postText = (id: string): string =>
  store.run?.posts.find((p) => p.id === id)?.message || 'không có chữ';
function closeRun(): void {
  store.run = null;
  store.posts = [];
}
</script>

<template>
  <!-- Bảng bên phải nằm trong phần chính, nên điện thoại phải mở phần chính khi có bảng -->
  <PageColumns :open="pane || panel !== ''">
    <template #rail>
      <PageRail
        v-model="railPicked"
        title="Trang và nick"
        add-to="/facebook/pages"
        :rows="rows"
        :top="top"
        :menu="[{ label: 'Thêm nick cá nhân', icon: Plus, to: '/facebook/personal' }]"
      >
        <template #end="{ id }">
          <NickTick
            v-if="id !== 'all' && !store.run"
            :on="draft.pickedAccs.includes(id)"
            :label="`Đăng bằng ${rows.find((r) => r.id === id)?.name}`"
            @flip="draft.flipAcc(id)"
          />
        </template>
      </PageRail>
    </template>

    <template #list>
      <ListPane v-if="store.run" rail title="Đang share" :sub="`${items.length} lượt, theo thứ tự`">
        <template #lead>
          <span class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
        </template>
        <ListRow
          v-for="(i, n) in items"
          :key="n"
          :title="nameOf(i.groupId)"
          :right="i.state === 'done' ? 'Đã đăng' : i.state === 'skipped' ? 'Bỏ qua' : ''"
          :sub="`${draft.optionOf(i.identity).name}${store.run.posts.length > 1 ? `, bài: ${postText(i.postId)}` : ''}`"
          :on="i === store.current"
          :aria-current="i === store.current ? 'step' : undefined"
          :icon="i.state === 'done' ? Check : i.state === 'skipped' ? Minus : UsersRound"
          :tone="i.state === 'done' ? 'good' : 'mute'"
          still
        />
        <template v-if="!layout.isDesktop" #foot>
          <button type="button" class="pbtn is-main w-full" @click="pane = true">Share tiếp</button>
        </template>
      </ListPane>

      <ListPane
        v-else
        v-model:search="search"
        rail
        title="Share vào nhóm"
        :sub="sub"
        :placeholder="draft.groups.length > 5 ? 'Tìm nhóm' : ''"
      >
        <template #lead>
          <span class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
        </template>
        <template #actions>
          <button
            type="button"
            class="icon-btn"
            title="Lấy nhóm từ Facebook"
            aria-label="Lấy nhóm từ Facebook"
            @click="panel = 'import'"
          >
            <Loader2 v-if="draft.importing" class="h-4.5 w-4.5 animate-spin" />
            <Download v-else class="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            class="icon-btn"
            title="Thêm nhóm bằng link"
            aria-label="Thêm nhóm bằng link"
            :disabled="!store.ready"
            @click="edit()"
          >
            <Plus class="h-5 w-5" />
          </button>
        </template>
        <template v-if="shown.length" #filters>
          <div class="flex gap-1.5 px-3 pb-2.5">
            <button type="button" class="chip" @click="flipAll">
              {{ allOn ? 'Bỏ chọn hết' : `Chọn hết ${shown.length} nhóm` }}
            </button>
          </div>
        </template>

        <p
          v-if="store.error"
          role="alert"
          class="mx-1 mb-2 rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[13px] text-[#ffb4a8]"
        >
          {{ store.error }}
        </p>
        <ListRow
          v-for="g in shown"
          :key="g.id"
          :title="g.name"
          :icon="UsersRound"
          tone="mute"
          @click="draft.flip(g.id)"
        >
          <template #sub>
            <span
              class="block truncate text-[13px]"
              :class="{
                'text-(--dim)': state(g).tone === 'dim',
                'text-[#ffc857]': state(g).tone === 'wait',
                'text-[#ffb4a8]': state(g).tone === 'bad',
              }"
              >{{ state(g).text }}</span
            >
            <span v-if="whoText(g)" class="block truncate text-xs text-(--dim)">{{
              whoText(g)
            }}</span>
          </template>
          <template #end>
            <button
              type="button"
              class="icon-btn -mx-1"
              :title="`Chỉnh ${g.name}`"
              :aria-label="`Chỉnh ${g.name}`"
              @click.stop="edit(g)"
            >
              <Settings2 class="h-4 w-4" />
            </button>
            <NickTick
              :on="draft.picked.includes(g.id)"
              :label="`Chọn ${g.name}`"
              @flip="draft.flip(g.id)"
            />
          </template>
        </ListRow>
        <p v-if="!store.ready && !store.error" class="py-10 text-center">
          <Loader2 class="mx-auto h-5 w-5 animate-spin text-(--chat-tick)" />
        </p>
        <div
          v-else-if="!shown.length && !store.error"
          class="px-4 py-10 text-center text-sm text-[#93a3b4]"
        >
          <p>
            {{
              draft.groups.length
                ? 'Không có nhóm nào khớp.'
                : draft.accs.length
                  ? 'Acc đang chọn chưa có nhóm nào.'
                  : 'Chưa có nhóm nào.'
            }}
          </p>
          <button
            v-if="!draft.groups.length"
            type="button"
            class="pbtn mt-3"
            @click="panel = 'import'"
          >
            <Download class="h-4 w-4" /> Lấy nhóm từ Facebook
          </button>
        </div>
        <template v-if="!layout.isDesktop" #foot>
          <button type="button" class="pbtn is-main w-full" @click="pane = true">
            {{
              draft.pickedGroups.length
                ? `Tiếp tục với ${draft.pickedGroups.length} nhóm`
                : 'Chọn bài và lời dẫn'
            }}
          </button>
        </template>
      </ListPane>
    </template>

    <ShareRun v-if="store.run" @back="pane = false" @close="closeRun" />
    <ShareCompose v-else @back="pane = false" @posts="panel = 'posts'" @accs="panel = 'accs'" />
    <NicksPanel
      v-if="panel === 'accs'"
      :rows="rows"
      :picked="draft.pickedAccs"
      title="Đăng bằng acc nào"
      ready="Chọn hết"
      @close="panel = ''"
      @toggle="draft.flipAcc"
      @ready="draft.setAccs(rows.map((r) => r.id))"
      @none="draft.setAccs([])"
    />
    <SharePostPicker v-else-if="panel === 'posts'" @close="panel = ''" />
    <ImportPanel v-else-if="panel === 'import'" @close="panel = ''" @add="edit()" />
    <GroupPanel
      v-else-if="panel === 'group'"
      :key="editing?.id"
      :group="editing"
      @close="panel = ''"
    />
  </PageColumns>
</template>
