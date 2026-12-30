<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Check, Download, Loader2, Lock, RefreshCw, ScanSearch, Send } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import NickPicture from '@/components/nick/NickPicture.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageGate from '@/components/page/PageGate.vue';
import PageHead from '@/components/page/PageHead.vue';
import PageRail from '@/components/page/PageRail.vue';
import ZaloNickGate from '@/components/zalo/ZaloNickGate.vue';
import { OUTREACH_NICK_KEY, scopeKey } from '@/stores/outreach';
import { useToastStore } from '@/stores/toast';
import { bulkForm, makeTarget } from '@/utils/bulkForm';
import { exportGroupMembersFile } from '@/utils/exportMembers';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { useZaloNickRows } from '@/utils/zaloNickRows';
import { zaloGroupApi, type ZaloGroup, type ZaloGroupMember } from '@/utils/zaloApi';

/** Quét thành viên của các nhóm Zalo mà nick đang tham gia, rồi tải về hoặc đưa sang Nhắn hàng loạt. */
const MAX_SHOWN = 300;
/** Bằng giới hạn một chiến dịch chào khách */
const MAX_GREET = 1000;
const ROLE: Record<ZaloGroupMember['role'], string> = {
  owner: 'Trưởng nhóm',
  deputy: 'Phó nhóm',
  member: 'Thành viên',
};

const router = useRouter();
const toast = useToastStore();
const { rows: nicks, nick, pick: pickNick } = useZaloNickRows('telehub_zalo_group_nick');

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
const headSub = computed(() => {
  if (!members.value.length) return `${group.value?.total || 0} người`;
  const got = `Quét được ${members.value.length}/${group.value?.total || 0} người`;
  return selected.value.length ? `Đã chọn ${selected.value.length}, ${got.toLowerCase()}` : got;
});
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
  if (!list.length) return;
  const done = exportGroupMembersFile({
    platform: 'zalo',
    groupName: group.value?.name || 'nhom-zalo',
    format: 'csv',
    members: list.map((m) => ({
      id: m.uid,
      name: m.name,
      avatar: m.avatar,
      role: m.role === 'owner' ? 'owner' : m.role === 'deputy' ? 'admin' : '',
      friend: m.friend,
    })),
  });
  toast.success(`Đã xuất ${done.count.toLocaleString('vi-VN')} thành viên (${done.filename})`);
}
function greet(): void {
  const id = nick.value?.id;
  if (!id || !group.value) return;
  const form = bulkForm('zalo', id);
  form.source = 'group';
  form.picks.group = { chips: ['all'], plus: [], minus: [] };
  form.group = {
    account: id,
    chat: group.value.chat,
    name: group.value.name,
    note: '',
    people: selected.value.map((m) =>
      makeTarget({
        to: `u${m.uid}`,
        name: m.name,
        avatar: m.avatar,
        account: id,
        admin: m.role !== 'member',
      })
    ),
  };
  localStorage.setItem(`${OUTREACH_NICK_KEY}zalo`, scopeKey('zalo', id));
  void router.push('/zalo/outreach');
}

// Nick vừa nối lại thì đọc nhóm luôn, khỏi phải bấm
watch(
  () => `${nick.value?.id || ''}|${nick.value?.live || false}`,
  (now, before) => {
    if (now.split('|')[0] !== before?.split('|')[0]) {
      close();
      groups.value = [];
      groupsError.value = '';
    }
    if (nick.value?.live && groups.value.length === 0) void loadGroups();
  },
  { immediate: true }
);
</script>

<template>
  <ZaloNickGate :ready="Boolean(nick)">
    <PageGate
      v-if="outdated"
      title="Điện thoại chưa có phần quét nhóm"
      text="Cài bản mới trên điện thoại rồi bấm Thử lại."
    >
      <button type="button" class="pbtn is-main" @click="loadGroups">Thử lại</button>
    </PageGate>
    <PageColumns v-else-if="nick" :open="Boolean(group)">
      <template #rail>
        <PageRail
          :model-value="nick.id"
          title="Nick Zalo"
          add-to="/zalo"
          :rows="nicks"
          @update:model-value="pickNick"
        />
      </template>
      <template #list>
        <ListPane
          v-model:search="groupSearch"
          rail
          title="Quét nhóm"
          :sub="groups.length ? `${groups.length} nhóm của ${nick.name}` : nick.name"
          placeholder="Tìm nhóm"
        >
          <template #lead><NickPicture :nick="nick" /></template>
          <template #actions>
            <button
              type="button"
              class="icon-btn"
              title="Tải lại"
              aria-label="Tải lại danh sách nhóm"
              :disabled="groupsLoading"
              @click="loadGroups"
            >
              <RefreshCw class="h-4.5 w-4.5" :class="groupsLoading ? 'animate-spin' : ''" />
            </button>
          </template>
          <p
            v-if="groupsError"
            role="alert"
            class="mx-1 mb-2 rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[13px] text-[#ffb4a8]"
          >
            {{ groupsError }}
          </p>
          <p v-if="groupsLoading && !groups.length" class="py-10 text-center">
            <Loader2 class="mx-auto h-5 w-5 animate-spin text-(--chat-tick)" />
          </p>
          <p
            v-else-if="!shownGroups.length && !groupsError"
            class="px-4 py-10 text-center text-sm text-[#93a3b4]"
          >
            {{
              groups.length
                ? 'Không có nhóm nào khớp.'
                : nick.live
                  ? 'Nick này chưa ở trong nhóm nào.'
                  : 'Nick đang mất kết nối tới Zalo.'
            }}
          </p>
          <ListRow
            v-for="g in shownGroups"
            :key="g.chat"
            :title="g.name"
            :sub="`${g.total} người${g.admin ? ', nick này quản lý' : ''}`"
            :on="group?.chat === g.chat"
            style="content-visibility: auto; contain-intrinsic-size: auto 60px"
            @click="scan(g)"
          >
            <template #lead><AccountPicture :src="g.avatar" :name="g.name" size="rail" /></template>
            <template v-if="g.locked" #end>
              <span title="Trưởng nhóm khoá xem thành viên" class="text-[#ffc857]">
                <Lock class="h-4 w-4" role="img" aria-label="Trưởng nhóm khoá xem thành viên" />
              </span>
            </template>
          </ListRow>
        </ListPane>
      </template>

      <div v-if="!group" class="m-auto max-w-sm p-6 text-center text-sm">
        <ScanSearch class="mx-auto h-10 w-10 text-[#42525f]" />
        <p class="mt-3 font-semibold text-white">Chọn một nhóm để quét</p>
        <p class="mt-1 text-[#93a3b4]">
          Lấy danh sách thành viên để nhắn hàng loạt hoặc tải về. Zalo không cho xem số điện thoại.
        </p>
      </div>
      <template v-else>
        <PageHead back :title="group.name" :sub="headSub" @back="close">
          <template #lead>
            <AccountPicture :src="group.avatar" :name="group.name" size="rail" />
          </template>
          <button
            type="button"
            class="icon-btn"
            aria-label="Quét lại"
            title="Quét lại"
            :disabled="scanning"
            @click="scan(group)"
          >
            <RefreshCw class="h-4.5 w-4.5" :class="scanning ? 'animate-spin' : ''" />
          </button>
        </PageHead>

        <div
          v-if="members.length"
          class="flex shrink-0 flex-wrap items-center gap-2 border-b border-black/30 bg-[#17212b] px-3 py-2.5 lg:px-4"
        >
          <input
            v-model="search"
            type="search"
            placeholder="Tìm theo tên"
            aria-label="Tìm theo tên"
            class="field !w-auto min-w-40 flex-1 !py-1.5"
          />
          <button
            type="button"
            class="chip"
            :class="hideAdmins ? 'is-on' : ''"
            :aria-pressed="hideAdmins"
            @click="hideAdmins = !hideAdmins"
          >
            Ẩn trưởng, phó nhóm
          </button>
          <button
            type="button"
            class="chip"
            :class="hideFriends ? 'is-on' : ''"
            :aria-pressed="hideFriends"
            @click="hideFriends = !hideFriends"
          >
            Ẩn bạn bè
          </button>
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto bg-[#0e1621] p-2 text-sm lg:p-3">
          <p
            v-if="scanError"
            role="alert"
            class="m-1 rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[#ffb4a8]"
          >
            {{ scanError }}
          </p>
          <p v-if="scanning && !members.length" class="py-16 text-center text-[#93a3b4]">
            <Loader2 class="mx-auto mb-3 h-6 w-6 animate-spin text-(--chat-tick)" />
            Đang quét. Nhóm đông có thể mất hơn một phút.
          </p>
          <p v-else-if="!members.length && !scanError" class="py-16 text-center text-[#93a3b4]">
            Zalo không trả về thành viên nào của nhóm này.
          </p>
          <template v-else-if="members.length">
            <p v-if="nameless && !scanning" class="px-3 pb-2 text-[13px] text-[#ffc857]">
              {{ nameless }} người chưa đọc được tên. Bấm nút quét lại để đọc tiếp.
            </p>
            <p v-if="!matched.length" class="py-16 text-center text-[#93a3b4]">Không có ai khớp.</p>
            <div class="grid gap-0.5 xl:grid-cols-2">
              <button
                v-for="m in matched.slice(0, MAX_SHOWN)"
                :key="m.uid"
                type="button"
                role="checkbox"
                :aria-checked="chosen.has(m.uid)"
                class="flex min-w-0 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left transition"
                :class="chosen.has(m.uid) ? 'bg-(--chat-own)/45' : 'hover:bg-white/5'"
                @click="toggle(m.uid)"
              >
                <AccountPicture :src="m.avatar" :name="m.name" size="sm" />
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-semibold text-white">{{
                    m.name || 'Chưa rõ tên'
                  }}</span>
                  <span
                    v-if="m.role !== 'member' || m.friend"
                    class="block truncate text-[13px] text-[#93a3b4]"
                    >{{
                      [m.role !== 'member' && ROLE[m.role], m.friend && 'Bạn bè']
                        .filter(Boolean)
                        .join(', ')
                    }}</span
                  >
                </span>
                <span
                  class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                  :class="
                    chosen.has(m.uid) ? 'bg-(--chat-main) text-white' : 'border-2 border-white/25'
                  "
                  ><Check v-if="chosen.has(m.uid)" class="h-3.5 w-3.5"
                /></span>
              </button>
            </div>
            <p
              v-if="matched.length > MAX_SHOWN"
              class="py-3 text-center text-[13px] text-[#93a3b4]"
            >
              Còn {{ matched.length - MAX_SHOWN }} người nữa, gõ tên để tìm. Chọn tất cả vẫn tính
              đủ.
            </p>
          </template>
        </div>

        <footer
          v-if="members.length"
          class="flex shrink-0 flex-wrap items-center gap-2 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4"
        >
          <button type="button" class="chip" :disabled="!matched.length" @click="toggleAll">
            {{ allOn ? 'Bỏ chọn hết' : `Chọn tất cả ${matched.length} người` }}
          </button>
          <span v-if="selected.length > MAX_GREET" class="text-[13px] text-[#ffc857]"
            >Mỗi lần nhắn tối đa {{ MAX_GREET }} người</span
          >
          <div class="flex flex-wrap gap-2 max-lg:w-full max-lg:[&>*]:flex-1 lg:ml-auto">
            <button type="button" class="pbtn" :disabled="!matched.length" @click="exportCsv">
              <Download class="h-4 w-4" /> Tải về {{ selected.length || matched.length }} người
            </button>
            <button
              type="button"
              class="pbtn is-main"
              :disabled="!selected.length || selected.length > MAX_GREET"
              @click="greet"
            >
              <Send class="h-4 w-4" />
              {{ selected.length ? `Nhắn ${selected.length} người` : 'Nhắn hàng loạt' }}
            </button>
          </div>
        </footer>
      </template>
    </PageColumns>
  </ZaloNickGate>
</template>
