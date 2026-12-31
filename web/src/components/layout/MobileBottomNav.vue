<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Check, LayoutGrid, Plus } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import BottomSheet from '@/components/layout/BottomSheet.vue';
import PlatformTabs from '@/components/layout/PlatformTabs.vue';
import { useLayoutStore } from '@/stores/layout';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import { useNavMenu, type NavItem } from '@/utils/navMenu';
import { useNickPicker } from '@/utils/nickPicker';
import { plainName } from '@/utils/plainName';
import { usePlatformTabs } from '@/utils/platformTabs';

/** Thanh dưới điện thoại, giống nhau ở mọi nền tảng: Nick, Tin nhắn, Khách, Việc, Thêm. */
const route = useRoute();
const layout = useLayoutStore();
const mobileAcc = useMobileAccountStore();
const { main, groups, shared, system, isActive } = useNavMenu();
const { active, totalUnread, trouble } = usePlatformTabs();
const picker = useNickPicker();

const moreOpen = ref(false);
watch(
  () => route.path,
  () => {
    moreOpen.value = false;
  }
);

const picked = computed(() => picker.value.rows.find((r) => r.id === picker.value.picked));
/** Số tin ở các nền tảng khác, vì tin của nền tảng đang xem đã nằm ở nút Tin nhắn */
const elsewhere = computed(() => totalUnread.value - active.value.unread);
const tabs = computed(() => [
  { ...main.value[0], short: 'Tin nhắn' },
  { ...shared.value[1], short: 'Khách' },
  { ...shared.value[3], short: 'Việc' },
]);
const own = computed<NavItem[]>(() => [
  ...main.value.slice(1),
  ...groups.value.flatMap((g) => g.items),
]);
const sections = computed(() => [
  { title: `Riêng ${active.value.label}`, items: own.value },
  {
    title: 'Dùng chung',
    items: [shared.value[0], shared.value[2], ...shared.value.slice(4), ...system.value],
  },
]);
const moreActive = computed(() => sections.value.some((s) => s.items.some((i) => isActive(i.to))));
/** Có việc cần làm nằm trong bảng Thêm */
const moreTodo = computed(() =>
  [...own.value, shared.value[2]].some((i) => i.count > 0 && (i.tone === 'todo' || i.tone === 'wait'))
);

function pick(id: string): void {
  mobileAcc.sheetOpen = false;
  picker.value.pick(id);
}
const num = (n: number): string => (n > 99 ? '99+' : String(n));
const TAB =
  'relative flex h-full min-w-0 cursor-pointer flex-col items-center justify-center gap-1 text-xs font-medium';
</script>

<template>
  <nav
    aria-label="Điều hướng chính"
    data-bottom-nav
    class="shrink-0 border-t border-black/30 bg-[#17212b] lg:hidden"
    :class="layout.chatSliding ? 'fixed inset-x-0 bottom-0 z-5' : 'z-30'"
    style="padding-bottom: env(safe-area-inset-bottom)"
  >
    <div class="grid h-15 grid-cols-5 [--row-bg:#17212b]">
      <button
        type="button"
        :class="[TAB, picked ? 'text-white' : 'text-[#93a3b4]']"
        :aria-label="`Đổi nền tảng hoặc nick, đang chọn ${active.label}, ${picked?.name || picker.top?.name || 'chưa chọn nick'}`"
        aria-haspopup="dialog"
        @click="mobileAcc.sheetOpen = true"
      >
        <span class="relative" style="--av: 24px">
          <template v-if="picked">
            <TelegramAvatar
              v-if="picked.acc"
              :account-id="picked.acc.id"
              entity-id="me"
              :has-photo="picked.acc.hasPhoto"
              :name="picked.name"
              :fallback-color="picked.acc.color"
              size="rail"
              class="!text-[9px]"
            />
            <AccountPicture
              v-else
              :src="picked.src"
              :name="picked.name"
              size="rail"
              class="!text-[9px]"
            />
          </template>
          <PlatformIcon v-else :name="active.id" class="h-[22px] w-[22px]" />
          <span
            v-if="elsewhere"
            class="count is-corner absolute -top-2 left-3.5"
            title="Chưa đọc ở nền tảng khác"
            >{{ num(elsewhere) }}</span
          >
        </span>
        <span class="max-w-full truncate px-1">{{ picked ? plainName(picked.name) : picker.top?.short || 'Nick' }}</span>
      </button>
      <RouterLink
        v-for="t in tabs"
        :key="t.short"
        :to="t.to"
        :aria-current="isActive(t.to) ? 'page' : undefined"
        :class="[TAB, isActive(t.to) ? 'text-(--chat-tick)' : 'text-[#93a3b4]']"
      >
        <span class="relative">
          <component :is="t.icon" class="h-5 w-5" />
          <span v-if="t.count" class="count is-corner absolute -top-2 left-3">{{
            num(t.count)
          }}</span>
        </span>
        <span class="max-w-full truncate">{{ t.short }}</span>
      </RouterLink>
      <button
        type="button"
        :class="[TAB, moreOpen || moreActive ? 'text-(--chat-tick)' : 'text-[#93a3b4]']"
        aria-haspopup="dialog"
        @click="moreOpen = true"
      >
        <span class="relative">
          <LayoutGrid class="h-5 w-5" />
          <span
            v-if="trouble || moreTodo"
            class="absolute -top-1 -right-1.5 h-2.5 w-2.5 rounded-full border-2 border-[#17212b]"
            :class="trouble && !trouble.bad ? 'bg-amber-400' : 'bg-[#dc2f2f]'"
          />
        </span>
        <span>Thêm</span>
      </button>
    </div>
  </nav>

  <BottomSheet
    :open="moreOpen"
    title="Thêm"
    :sub="trouble ? trouble.text : `${active.running.hint}`"
    @close="moreOpen = false"
  >
    <section v-for="s in sections" :key="s.title" class="pb-3">
      <h3 class="px-2 pb-2 text-sm font-semibold text-[#93a3b4]">{{ s.title }}</h3>
      <div class="grid grid-cols-3 gap-2">
        <RouterLink
          v-for="i in s.items"
          :key="i.to"
          :to="i.to"
          :aria-current="isActive(i.to) ? 'page' : undefined"
          class="relative flex min-h-[76px] flex-col items-center justify-center gap-1.5 rounded-[13px] px-1.5 py-2.5 text-center text-[13px] leading-tight font-semibold"
          :class="isActive(i.to) ? 'bg-(--chat-own) text-white' : 'bg-white/5 active:bg-white/10'"
          @click="moreOpen = false"
        >
          <component :is="i.icon" class="h-5 w-5 shrink-0" />
          {{ i.label }}
          <span v-if="i.count && i.tone !== 'info'" class="count absolute top-1.5 right-1.5">{{
            num(i.count)
          }}</span>
        </RouterLink>
      </div>
    </section>
  </BottomSheet>

  <BottomSheet
    :open="mobileAcc.sheetOpen"
    :title="picker.title"
    :sub="picker.sub"
    @close="mobileAcc.sheetOpen = false"
  >
    <PlatformTabs class="pt-2 pb-3" />
    <button
      v-if="picker.top"
      type="button"
      class="side-row flex w-full items-center gap-3 px-2.5 py-2"
      :class="picked ? '' : 'is-on'"
      style="--av: 44px"
      :aria-pressed="!picked"
      @click="pick(picker.top.id)"
    >
      <span class="rail-all shrink-0"><component :is="picker.top.icon" class="h-5 w-5" /></span>
      <span class="min-w-0 flex-1">
        <span class="block truncate text-[15px] font-semibold">{{ picker.top.name }}</span>
        <span class="block truncate text-[13px] text-(--dim)">{{ picker.top.sub }}</span>
      </span>
      <span v-if="picker.top.count" class="count">{{ num(picker.top.count) }}</span>
      <Check v-if="!picked" class="h-4.5 w-4.5 shrink-0" />
    </button>
    <template v-for="(r, i) in picker.rows" :key="r.id">
    <p
      v-if="r.section && r.section !== picker.rows[i - 1]?.section"
      class="px-2.5 pt-3 pb-1 text-[13px] font-semibold text-[#93a3b4]"
    >
      {{ r.section }}
    </p>
    <button
      type="button"
      class="side-row flex w-full items-center gap-3 px-2.5 py-2"
      :class="r.id === picker.picked ? 'is-on' : ''"
      style="--av: 44px"
      :aria-pressed="r.id === picker.picked"
      @click="pick(r.id)"
    >
      <span class="relative shrink-0">
        <span class="block" :class="r.off ? 'opacity-60 grayscale-[.85]' : ''">
          <TelegramAvatar
            v-if="r.acc"
            :account-id="r.acc.id"
            entity-id="me"
            :has-photo="r.acc.hasPhoto"
            :name="r.name"
            :fallback-color="r.acc.color"
            size="rail"
          />
          <AccountPicture v-else :src="r.src" :name="r.name" size="rail" />
        </span>
        <span
          v-if="r.live"
          class="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-(--row-bg) bg-[#4dcd5e]"
        />
      </span>
      <span class="min-w-0 flex-1">
        <span class="block truncate text-[15px] font-semibold">{{ r.name }}</span>
        <span
          class="block truncate text-[13px]"
          :class="r.off && r.id !== picker.picked ? 'text-[#ffb4a8]' : 'text-(--dim)'"
          >{{ r.sub }}</span
        >
      </span>
      <span v-if="r.count" class="count">{{ num(r.count) }}</span>
      <Check v-if="r.id === picker.picked" class="h-4.5 w-4.5 shrink-0" />
    </button>
    </template>
    <RouterLink
      :to="picker.addTo"
      class="side-row flex w-full items-center gap-3 px-2.5 py-2"
      @click="mobileAcc.sheetOpen = false"
    >
      <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/8">
        <Plus class="h-5 w-5" />
      </span>
      <span class="text-[15px] font-semibold">Thêm hoặc quản lý nick</span>
    </RouterLink>
  </BottomSheet>
</template>
