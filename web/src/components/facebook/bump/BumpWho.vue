<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2, RotateCcw, Send } from 'lucide-vue-next';
import AccountAvatar from '@/components/facebook/AccountAvatar.vue';
import PageManagerSelect from '@/components/facebook/PageManagerSelect.vue';
import NickTick from '@/components/page/NickTick.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookBumpStore } from '@/stores/facebookBump';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { accountKey, actorOf, useBumpAccounts } from '@/utils/bumpAccounts';
import type { BumpActor, BumpPost } from '@/utils/facebookApi';
import type { AccountOption } from '@/utils/facebookRail';

/** Bảng chọn ai bình luận bài này, chấm thử từng acc. */
const props = defineProps<{
  post: BumpPost;
  /** Tự chấm. Chế độ nhắc thì không cần chấm thử */
  auto: boolean;
  /** Trang chỉ gửi được kiểu tệp này khi đi qua nick quản lý */
  needsVia: (o: AccountOption) => boolean;
}>();
const actors = defineModel<BumpActor[]>({ required: true });
const emit = defineEmits<{ close: []; trial: [o: AccountOption] }>();

const VIA_KEY = 'telehub_bump_page_admin';
const store = useFacebookBumpStore();
const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const { cookieNicks, nickOptions, choices, isProven, stoppedOf } = useBumpAccounts();
const mine = (o: AccountOption): BumpActor | undefined => actorOf(actors.value, o);

const admins = ref<Record<string, string>>(readAdmins());
function readAdmins(): Record<string, string> {
  try {
    return (JSON.parse(localStorage.getItem(VIA_KEY) || '{}') as Record<string, string>) || {};
  } catch {
    return {};
  }
}
function defaultVia(pageId: string): string {
  const used = store.posts
    .flatMap((p) => p.actors)
    .find((a) => a.kind === 'page' && a.id === pageId && a.via);
  const usable = cookieNicks.value.filter((a) => personal.managesPage(a.id, pageId) !== false);
  const saved = admins.value[pageId] || used?.via || '';
  if (usable.some((a) => a.id === saved)) return saved;
  const manager = usable.find((a) => personal.managesPage(a.id, pageId));
  return manager?.id || (usable.length === 1 ? usable[0].id : '');
}
function toggle(o: AccountOption): void {
  actors.value = mine(o)
    ? actors.value.filter((a) => !(a.kind === o.kind && a.id === o.id))
    : [
        ...actors.value,
        {
          kind: o.kind === 'page' ? 'page' : 'nick',
          id: o.id,
          via: o.kind === 'page' ? defaultVia(o.id) : '',
        },
      ];
}
function setVia(o: AccountOption, via: string): void {
  admins.value = { ...admins.value, [o.id]: via };
  localStorage.setItem(VIA_KEY, JSON.stringify(admins.value));
  actors.value = actors.value.map((a) => (a.kind === 'page' && a.id === o.id ? { ...a, via } : a));
}
/** Nick quản lý cũng vào chấm với tên của chính nick đó */
const managerOf = (o: AccountOption): AccountOption | undefined =>
  nickOptions.value.find((n) => n.id === mine(o)?.via);

/** Dòng nhỏ dưới tên nick: quản lý Trang nào trong các Trang đang bật */
function roleText(o: AccountOption): { text: string; tone: string } | null {
  if (o.kind !== 'nick' || !fb.enabledPages.length) return null;
  const roles = fb.enabledPages.map((p) => ({ p, manages: personal.managesPage(o.id, p.id) }));
  const names = roles.filter((r) => r.manages).map((r) => r.p.name);
  if (names.length) return { text: `Quản lý ${names.join(', ')}`, tone: 'text-[#7ee0a0]' };
  return {
    text: roles.every((r) => r.manages === false)
      ? 'Không quản lý Trang nào'
      : 'Chưa kiểm tra quản lý Trang',
    tone: 'text-[#93a3b4]',
  };
}
function stateText(o: AccountOption): { text: string; tone: string } {
  if (!props.auto || !mine(o))
    return { text: o.kind === 'page' ? 'Trang' : 'Nick cá nhân', tone: 'text-[#93a3b4]' };
  if (stoppedOf(o)) return { text: 'Đang ngừng', tone: 'text-[#ffb4a8]' };
  return isProven(o, props.post)
    ? { text: 'Chạy được', tone: 'text-[#7ee0a0]' }
    : { text: 'Chưa chấm thử', tone: 'text-[#ffc857]' };
}
const sub = computed(() =>
  actors.value.length ? `Đang chọn ${actors.value.length} acc` : 'Chưa chọn acc nào'
);
</script>

<template>
  <SidePanel title="Ai bình luận" :sub="sub" @close="emit('close')">
    <p class="mb-3 text-[13px] text-[#93a3b4]">
      Chọn nhiều acc thì thay phiên nhau, mỗi lượt chỉ một acc.
      <template v-if="auto">Acc nào chấm thử được rồi mới tự chạy.</template>
    </p>
    <p v-if="!choices.length" class="px-4 py-10 text-center text-[#93a3b4]">
      Chưa có nick nào có cookie và chưa bật Trang nào.
    </p>
    <ul class="-mx-2 space-y-1">
      <li
        v-for="o in choices"
        :key="accountKey(o)"
        class="rounded-xl"
        :class="mine(o) ? 'bg-[#0e1621]/60' : ''"
      >
        <div class="flex items-center gap-3 px-2.5 py-2.5">
          <button
            type="button"
            class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
            tabindex="-1"
            @click="toggle(o)"
          >
            <AccountAvatar :option="o" />
            <span class="min-w-0">
              <span class="block truncate font-semibold text-white">{{ o.name }}</span>
              <span class="block truncate text-[13px]" :class="stateText(o).tone">{{
                stateText(o).text
              }}</span>
              <span v-if="roleText(o)" class="block truncate text-xs" :class="roleText(o)?.tone">{{
                roleText(o)?.text
              }}</span>
            </span>
          </button>
          <button
            v-if="auto && mine(o)"
            type="button"
            class="chip"
            :disabled="store.busy !== '' || Boolean(store.state?.running)"
            @click="emit('trial', o)"
          >
            <Loader2
              v-if="store.busy === `trial:${accountKey(o)}`"
              class="h-3.5 w-3.5 animate-spin"
            />
            <Send v-else class="h-3.5 w-3.5" />
            {{ store.busy === `trial:${accountKey(o)}` ? 'Đang chấm' : 'Chấm thử' }}
          </button>
          <NickTick :on="Boolean(mine(o))" :label="`Chọn ${o.name}`" @flip="toggle(o)" />
        </div>
        <div v-if="auto && mine(o) && stoppedOf(o)" class="px-2.5 pb-2.5">
          <div
            class="flex items-center gap-2 rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[13px] text-[#ffb4a8]"
          >
            <p class="min-w-0 flex-1 break-words">{{ stoppedOf(o)?.reason }}</p>
            <button
              type="button"
              class="chip"
              :disabled="store.busy !== ''"
              @click="store.resume(accountKey(o))"
            >
              <RotateCcw class="h-3.5 w-3.5" /> Cho chạy lại
            </button>
          </div>
        </div>
        <div v-if="mine(o) && o.kind === 'page'" class="px-2.5 pb-3">
          <p class="mb-1.5 text-[13px] text-[#93a3b4]">Nick quản lý Trang này</p>
          <p v-if="!nickOptions.length" class="text-[13px] text-[#ffc857]">
            Chưa có nick cá nhân nào có cookie. Thêm ở mục Nick cá nhân.
          </p>
          <template v-else>
            <PageManagerSelect
              :model-value="mine(o)?.via || ''"
              :page-id="o.id"
              :page-name="o.name"
              @update:model-value="setVia(o, $event)"
            />
            <p
              v-if="!mine(o)?.via"
              class="mt-1.5 text-[13px]"
              :class="needsVia(o) ? 'text-[#ffc857]' : 'text-[#93a3b4]'"
            >
              {{
                needsVia(o)
                  ? 'Bài này phải chọn nick thì Trang mới chấm được.'
                  : 'Cần có khi Trang gửi video, nhãn dán.'
              }}
            </p>
            <div v-if="managerOf(o)" class="mt-2 flex items-center justify-between gap-3">
              <span>Cho nick này vào chấm luôn</span>
              <SwitchToggle
                small
                label="Cho nick này vào chấm luôn"
                :model-value="Boolean(mine(managerOf(o)!))"
                @update:model-value="toggle(managerOf(o)!)"
              />
            </div>
          </template>
        </div>
      </li>
    </ul>
    <template #foot>
      <button type="button" class="pbtn is-main w-full" @click="emit('close')">Xong</button>
    </template>
  </SidePanel>
</template>
