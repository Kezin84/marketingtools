<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ArrowLeft, Download, Loader2, Lock, RefreshCw, Search, Send } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import { OUTREACH_NICK_KEY, scopeKey, useOutreachStore } from '@/stores/outreach';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';
import { downloadCsv } from '@/utils/csv';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { zaloGroupApi, type ZaloGroup, type ZaloGroupMember } from '@/utils/zaloApi';

/** Quét thành viên của các nhóm Zalo mà nick đang tham gia, rồi tải về hoặc đưa sang Chào khách. */
const NICK_KEY = 'telehub_zalo_group_nick';
const MAX_SHOWN = 300;
/** Bằng giới hạn một chiến dịch chào khách */
const MAX_GREET = 1000;
const ROLE: Record<ZaloGroupMember['role'], string> = {
  owner: 'Trưởng nhóm',
  deputy: 'Phó nhóm',
  member: 'Thành viên',
};

const router = useRouter();
const zalo = useZaloStore();
const chat = useZaloChatStore();
const outreach = useOutreachStore();

const nicks = computed(() =>
  zalo.accounts.map((a) => ({
    id: a.id,
    name: chat.nickName(a.id),
    avatarUrl: a.avatarUrl,
    ready: chat.states[a.id]?.phase === 'connected',
  }))
);
const pickedNick = ref(localStorage.getItem(NICK_KEY) || '');
const nick = computed(
  () =>
    nicks.value.find((n) => n.id === pickedNick.value) ||
    nicks.value.find((n) => n.ready) ||
    nicks.value[0]
);
function pickNick(id: string): void {
  pickedNick.value = id;
  localStorage.setItem(NICK_KEY, id);
}

// ---- Nhóm ----
const groups = ref<ZaloGroup[]>([]);
const groupsLoading = ref(false);
const groupsError = ref('');
const groupSearch = ref('');
const outdated = ref(false);
let groupsVersion = 0;

async function loadGroups(): Promise<void> {
  const id = nick.value?.id;
  const at = ++groupsVersion;
  if (!id) return;
  groupsLoading.value = true;
  groupsError.value = '';
  try {
    const list = await zaloGroupApi.list(id);
    if (at !== groupsVersion) return;
    groups.value = list;
    outdated.value = false;
  } catch (err) {
    if (at !== groupsVersion) return;
    outdated.value = err instanceof WorkerOutdatedError;
    groupsError.value = (err as Error).message;
  } finally {
    if (at === groupsVersion) groupsLoading.value = false;
  }
}
const shownGroups = computed(() => {
  const q = groupSearch.value.trim().toLowerCase();
  return groups.value.filter((g) => !q || g.name.toLowerCase().includes(q));
});

// ---- Thành viên ----
const group = ref<ZaloGroup | null>(null);
const members = ref<ZaloGroupMember[]>([]);
const scanning = ref(false);
const scanError = ref('');
const search = ref('');
const hideAdmins = ref(true);
const hideFriends = ref(false);
const chosen = ref(new Set<string>());
let scanVersion = 0;

function close(): void {
  scanVersion++;
  group.value = null;
  members.value = [];
  chosen.value = new Set();
  scanning.value = false;
  scanError.value = '';
  search.value = '';
}
async function scan(g: ZaloGroup): Promise<void> {
  const id = nick.value?.id;
  if (!id) return;
  if (group.value?.chat !== g.chat) close();
  group.value = g;
  const at = ++scanVersion;
  scanning.value = true;
  scanError.value = '';
  try {
    const res = await zaloGroupApi.members(id, g.chat);
    if (at !== scanVersion) return;
    group.value = res.group;
    members.value = res.members;
    const now = new Set(res.members.map((m) => m.uid));
    chosen.value = new Set([...chosen.value].filter((uid) => now.has(uid)));
  } catch (err) {
    if (at === scanVersion) scanError.value = (err as Error).message;
  } finally {
    if (at === scanVersion) scanning.value = false;
  }
}

const matched = computed(() => {
  const q = search.value.trim().toLowerCase();
  return members.value.filter(
    (m) =>
      (!q || m.name.toLowerCase().includes(q)) &&
      (!hideAdmins.value || m.role === 'member') &&
      (!hideFriends.value || !m.friend)
  );
});
const nameless = computed(() => members.value.filter((m) => !m.name).length);
/** Người đã chọn mà đang bị bộ lọc ẩn thì không tính */
const selected = computed(() => matched.value.filter((m) => chosen.value.has(m.uid)));
const allOn = computed(
  () => matched.value.length > 0 && selected.value.length === matched.value.length
);
function toggle(uid: string): void {
  const next = new Set(chosen.value);
  if (!next.delete(uid)) next.add(uid);
  chosen.value = next;
}
function toggleAll(): void {
  const next = new Set(chosen.value);
  const on = !allOn.value;
  for (const m of matched.value) {
    if (on) next.add(m.uid);
    else next.delete(m.uid);
  }
  chosen.value = next;
}

function exportCsv(): void {
  const list = selected.value.length ? selected.value : matched.value;
  downloadCsv(
    'thanh-vien-nhom.csv',
    ['Tên', 'Vai trò', 'Bạn bè', 'UID', 'Nhóm'],
    list.map((m) => [m.name, ROLE[m.role], m.friend ? 'Có' : 'Không', m.uid, group.value?.name || ''])
  );
}
function greet(): void {
  const id = nick.value?.id;
  if (!id || !group.value) return;
  const draft = outreach.draftOf('zalo', id);
  draft.source = 'group';
  draft.group = {
    name: group.value.name,
    people: selected.value.map((m) => ({
      to: `u${m.uid}`,
      name: m.name,
      avatar: m.avatar,
      account: id,
      until: 0,
      unanswered: false,
      greetedAt: 0,
    })),
  };
  localStorage.setItem(`${OUTREACH_NICK_KEY}zalo`, scopeKey('zalo', id));
  void router.push('/zalo/outreach');
}

// Nick vừa nối lại thì đọc nhóm luôn, khỏi phải bấm
watch(
  () => `${nick.value?.id || ''}|${nick.value?.ready || false}`,
  (now, before) => {
    if (now.split('|')[0] !== before?.split('|')[0]) {
      close();
      groups.value = [];
      groupsError.value = '';
    }
    if (nick.value?.ready && groups.value.length === 0) void loadGroups();
  },
  { immediate: true }
);
onMounted(() => {
  if (zalo.loadState === 'idle') void zalo.load();
});

const card = 'rounded-2xl border border-slate-800 bg-slate-900/70 p-4';
const field =
  'flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 focus-within:border-blue-500';
const input =
  'w-full min-w-0 bg-transparent py-2 text-base text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm';
const iconBtn =
  'shrink-0 cursor-pointer rounded-xl border border-slate-700 p-2.5 text-slate-200 transition hover:bg-slate-800 disabled:cursor-default disabled:opacity-50';
</script>

<template>
  <div class="h-full overflow-y-auto bg-slate-950 p-4 text-sm text-slate-200 lg:p-6">
    <div class="mx-auto max-w-6xl space-y-5">
      <header>
        <h1 class="text-lg font-bold text-white">Quét nhóm Zalo</h1>
        <p class="mt-1 text-slate-400">
          Lấy danh sách thành viên của nhóm mà nick đang ở trong. Zalo không cho xem số điện thoại của
          họ.
        </p>
      </header>

      <div v-if="!nick" :class="[card, 'py-10 text-center text-slate-400']">
        <p v-if="zalo.loadState === 'idle' || zalo.loadState === 'loading'">
          <Loader2 class="mx-auto h-5 w-5 animate-spin text-sky-400" />
        </p>
        <template v-else-if="zalo.loadState === 'ready'">
          <p>Chưa có nick Zalo nào.</p>
          <RouterLink
            to="/zalo"
            class="mt-3 inline-block rounded-xl bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-500"
            >Thêm nick Zalo</RouterLink
          >
        </template>
        <template v-else>
          <p>{{ zalo.loadError }}</p>
          <button
            type="button"
            class="mt-3 cursor-pointer rounded-xl border border-slate-700 px-4 py-2 font-semibold hover:bg-slate-800"
            @click="zalo.load()"
          >
            Thử lại
          </button>
        </template>
      </div>

      <template v-else>
        <div role="group" aria-label="Quét bằng nick" class="flex flex-wrap gap-2">
          <button
            v-for="n in nicks"
            :key="n.id"
            type="button"
            :aria-pressed="nick.id === n.id"
            class="flex max-w-60 cursor-pointer items-center gap-2.5 rounded-xl border py-1.5 pr-3.5 pl-2 text-left transition"
            :class="
              nick.id === n.id
                ? 'border-sky-500/60 bg-sky-500/15'
                : 'border-slate-800 bg-slate-900/70 hover:bg-slate-800'
            "
            @click="pickNick(n.id)"
          >
            <AccountPicture :src="n.avatarUrl" :name="n.name" size="sm" />
            <span class="min-w-0">
              <span class="block truncate text-xs font-semibold text-white">{{ n.name }}</span>
              <span class="block text-[11px]" :class="n.ready ? 'text-emerald-300' : 'text-amber-300'">
                {{ n.ready ? 'Đang kết nối' : 'Mất kết nối' }}
              </span>
            </span>
          </button>
        </div>

        <div v-if="outdated" :class="card">
          <p class="font-semibold text-white">Worker trên điện thoại chưa có phần quét nhóm</p>
          <p class="mt-1 text-slate-400">Cài bản worker mới rồi bấm Thử lại.</p>
          <button
            type="button"
            class="mt-3 cursor-pointer rounded-xl border border-slate-700 px-4 py-2 font-semibold hover:bg-slate-800"
            @click="loadGroups"
          >
            Thử lại
          </button>
        </div>
        <div v-else class="grid grid-cols-1 items-start gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          <section :class="[card, group ? 'hidden lg:block' : '']">
            <h2 class="mb-3 text-sm font-bold text-white">
              Nhóm <span class="font-normal text-slate-400">{{ groups.length || '' }}</span>
            </h2>
            <div class="flex items-center gap-2">
              <label :class="field">
                <Search class="h-4 w-4 shrink-0 text-slate-500" />
                <input v-model="groupSearch" placeholder="Tìm nhóm" aria-label="Tìm nhóm" :class="input" />
              </label>
              <button
                type="button"
                aria-label="Tải lại danh sách nhóm"
                title="Tải lại"
                :disabled="groupsLoading"
                :class="iconBtn"
                @click="loadGroups"
              >
                <RefreshCw class="h-4 w-4" :class="groupsLoading ? 'animate-spin' : ''" />
              </button>
            </div>
            <p v-if="groupsError" role="alert" class="mt-3 rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">
              {{ groupsError }}
            </p>
            <p v-if="groupsLoading && !groups.length" class="py-8 text-center">
              <Loader2 class="mx-auto h-5 w-5 animate-spin text-sky-400" />
            </p>
            <p v-else-if="!shownGroups.length && !groupsError" class="py-8 text-center text-xs text-slate-400">
              {{
                groups.length
                  ? 'Không có nhóm nào khớp.'
                  : nick.ready
                    ? 'Nick này chưa ở trong nhóm nào.'
                    : 'Nick đang mất kết nối tới Zalo.'
              }}
            </p>
            <ul v-else class="mt-3 max-h-[60vh] space-y-0.5 overflow-y-auto">
              <li v-for="g in shownGroups" :key="g.chat">
                <button
                  type="button"
                  :aria-pressed="group?.chat === g.chat"
                  class="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-2 text-left transition"
                  :class="group?.chat === g.chat ? 'bg-sky-500/15' : 'hover:bg-slate-800/60'"
                  @click="scan(g)"
                >
                  <AccountPicture :src="g.avatar" :name="g.name" size="sm" />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate font-medium text-slate-100">{{ g.name }}</span>
                    <span class="block text-[11px] text-slate-400"
                      >{{ g.total }} thành viên{{ g.admin ? ' · nick này quản trị' : '' }}</span
                    >
                  </span>
                  <Lock
                    v-if="g.locked"
                    class="h-3.5 w-3.5 shrink-0 text-amber-300"
                    role="img"
                    aria-label="Trưởng nhóm khóa xem thành viên"
                  />
                </button>
              </li>
            </ul>
          </section>

          <section :class="[card, group ? '' : 'hidden lg:block']">
            <p v-if="!group" class="py-16 text-center text-slate-400">Bấm một nhóm để quét thành viên.</p>
            <div v-else class="space-y-3">
              <div class="flex items-center gap-3">
                <button type="button" aria-label="Quay lại danh sách nhóm" :class="[iconBtn, 'lg:hidden']" @click="close">
                  <ArrowLeft class="h-4 w-4" />
                </button>
                <div class="min-w-0 flex-1">
                  <h2 class="truncate text-sm font-bold text-white">{{ group.name }}</h2>
                  <p class="text-xs text-slate-400">
                    {{
                      members.length
                        ? `Quét được ${members.length} người, không tính nick này. Nhóm có ${group.total} thành viên.`
                        : `${group.total} thành viên`
                    }}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Quét lại"
                  title="Quét lại"
                  :disabled="scanning"
                  :class="iconBtn"
                  @click="scan(group)"
                >
                  <RefreshCw class="h-4 w-4" :class="scanning ? 'animate-spin' : ''" />
                </button>
              </div>

              <p v-if="scanError" role="alert" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">
                {{ scanError }}
              </p>
              <p v-if="scanning && !members.length" class="py-12 text-center text-slate-400">
                <Loader2 class="mx-auto mb-2 h-5 w-5 animate-spin text-sky-400" />
                Đang quét. Nhóm đông có thể mất hơn một phút.
              </p>
              <p
                v-else-if="!members.length && !scanError"
                class="py-12 text-center text-xs text-slate-400"
              >
                Zalo không trả về thành viên nào của nhóm này.
              </p>
              <template v-else-if="members.length">
                <p v-if="nameless && !scanning" class="text-xs text-amber-200">
                  {{ nameless }} người chưa đọc được tên. Bấm Quét lại để đọc tiếp.
                </p>
                <label :class="field">
                  <Search class="h-4 w-4 shrink-0 text-slate-500" />
                  <input v-model="search" placeholder="Tìm theo tên" aria-label="Tìm theo tên" :class="input" />
                </label>
                <div class="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-300">
                  <label class="flex cursor-pointer items-center gap-2">
                    <input v-model="hideAdmins" type="checkbox" class="accent-sky-500" /> Ẩn trưởng, phó
                    nhóm
                  </label>
                  <label class="flex cursor-pointer items-center gap-2">
                    <input v-model="hideFriends" type="checkbox" class="accent-sky-500" /> Ẩn người đã
                    kết bạn
                  </label>
                </div>
                <p v-if="!matched.length" class="py-8 text-center text-xs text-slate-400">
                  Không có ai khớp bộ lọc.
                </p>
                <template v-else>
                  <label
                    class="flex cursor-pointer items-center gap-3 border-b border-slate-800 px-1 pb-2 text-xs font-semibold"
                  >
                    <input type="checkbox" class="accent-sky-500" :checked="allOn" @change="toggleAll" />
                    Chọn tất cả {{ matched.length }} người
                  </label>
                  <ul class="max-h-[50vh] overflow-y-auto">
                    <li v-for="m in matched.slice(0, MAX_SHOWN)" :key="m.uid">
                      <label
                        class="flex cursor-pointer items-center gap-3 rounded-lg px-1 py-1.5 hover:bg-slate-800/60"
                      >
                        <input
                          type="checkbox"
                          class="accent-sky-500"
                          :checked="chosen.has(m.uid)"
                          @change="toggle(m.uid)"
                        />
                        <AccountPicture :src="m.avatar" :name="m.name" size="sm" />
                        <span class="min-w-0 flex-1 truncate text-slate-100">{{
                          m.name || 'Chưa rõ tên'
                        }}</span>
                        <span v-if="m.role !== 'member'" class="shrink-0 text-[11px] text-amber-300">{{
                          ROLE[m.role]
                        }}</span>
                        <span v-if="m.friend" class="shrink-0 text-[11px] text-emerald-300">Bạn bè</span>
                      </label>
                    </li>
                  </ul>
                  <p v-if="matched.length > MAX_SHOWN" class="text-center text-xs text-slate-400">
                    Còn {{ matched.length - MAX_SHOWN }} người nữa, gõ tên để tìm. Chọn tất cả vẫn tính
                    đủ.
                  </p>
                  <div class="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3">
                    <button
                      type="button"
                      :disabled="!selected.length || selected.length > MAX_GREET"
                      class="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 font-semibold text-white transition hover:bg-blue-500 disabled:cursor-default disabled:opacity-40"
                      @click="greet"
                    >
                      <Send class="h-4 w-4" />
                      {{ selected.length ? `Chào ${selected.length} người` : 'Nhắn hàng loạt' }}
                    </button>
                    <button
                      type="button"
                      class="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 px-4 py-2 font-semibold transition hover:bg-slate-800"
                      @click="exportCsv"
                    >
                      <Download class="h-4 w-4" />
                      Tải CSV {{ selected.length || matched.length }} người
                    </button>
                    <span v-if="selected.length > MAX_GREET" class="text-xs text-amber-200"
                      >Mỗi lần chào tối đa {{ MAX_GREET }} người.</span
                    >
                  </div>
                </template>
              </template>
            </div>
          </section>
        </div>
      </template>
    </div>
  </div>
</template>
