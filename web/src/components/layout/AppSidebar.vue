<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { LogOut, PanelLeftClose, PanelLeftOpen, WifiOff } from 'lucide-vue-next';
import NavRow from '@/components/layout/NavRow.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import { useAuthStore } from '@/stores/auth';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useNavMenu } from '@/utils/navMenu';
import { usePlatformTabs } from '@/utils/platformTabs';

/** Menu trái: phần dùng chung đứng yên ở trên, bên dưới là phần riêng của nền tảng đang chọn. */
const router = useRouter();
const authStore = useAuthStore();
const layoutStore = useLayoutStore();
const { main, groups, shared, system, isActive } = useNavMenu();
const { active, trouble } = usePlatformTabs();

const NAV_COLLAPSED_WIDTH = 68;
const thin = computed(() => layoutStore.navCollapsed);
const sidebarStyle = computed(() =>
  layoutStore.isDesktop
    ? { width: `${thin.value ? NAV_COLLAPSED_WIDTH : layoutStore.navWidth}px` }
    : undefined
);

async function handleSignOut() {
  await authStore.logout();
  await router.push('/login');
}
</script>

<template>
  <aside
    aria-label="Menu chính"
    :style="sidebarStyle"
    class="hidden h-full shrink-0 flex-col overflow-hidden border-r border-black/30 bg-[#17212b] text-slate-200 lg:flex"
    :class="layoutStore.isResizing ? '' : 'transition-[width] duration-200 ease-out'"
  >
    <div
      class="flex shrink-0 items-center"
      :class="thin ? 'flex-col gap-1 pt-3 pb-2' : 'h-[61px] gap-2.5 pr-1.5 pl-3.5'"
    >
      <img
        src="/icon-192.png?v=3"
        alt=""
        class="h-9 w-9 shrink-0 rounded-xl bg-white object-cover"
      />
      <span v-if="!thin" class="min-w-0 flex-1 truncate text-[15px] font-extrabold text-white"
        >SUPER SONAI</span
      >
      <button
        type="button"
        class="icon-btn"
        :title="thin ? 'Mở rộng menu chính' : 'Thu gọn menu chính'"
        :aria-label="thin ? 'Mở rộng menu chính' : 'Thu gọn menu chính'"
        @click="layoutStore.navCollapsed = !layoutStore.navCollapsed"
      >
        <PanelLeftOpen v-if="thin" class="h-4.5 w-4.5" />
        <PanelLeftClose v-else class="h-4.5 w-4.5" />
      </button>
    </div>

    <nav class="min-h-0 flex-1 overflow-y-auto pb-2" :class="thin ? 'no-scrollbar px-2' : 'px-2.5'">
      <div class="mb-2.5 rounded-[14px] bg-[#0e1621]" :class="thin ? 'p-1' : 'p-[5px]'">
        <p v-if="!thin" class="px-2.5 pt-1 pb-0.5 text-xs font-semibold text-[#93a3b4]">
          Dùng chung
        </p>
        <NavRow
          v-for="i in shared"
          :key="i.to"
          :item="i"
          :active="isActive(i.to)"
          :thin="thin"
          ground
        />
      </div>

      <p
        class="flex items-center gap-2.5 text-[15px] font-bold text-white"
        :class="thin ? 'justify-center pt-1 pb-3' : 'px-2.5 pt-1 pb-1.5'"
        :title="active.label"
      >
        <PlatformIcon :name="active.id" class="h-5 w-5 shrink-0" />
        <span :class="thin ? 'sr-only' : 'truncate'">{{ active.label }}</span>
      </p>
      <!-- Chỉ hiện khi có chuyện -->
      <p
        v-if="trouble"
        role="status"
        :title="trouble.hint"
        class="mb-1 flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium"
        :class="[
          trouble.bad ? 'bg-rose-500/12 text-rose-300' : 'bg-amber-500/12 text-amber-300',
          thin ? 'justify-center' : '',
        ]"
      >
        <WifiOff class="h-3.5 w-3.5 shrink-0" />
        <span :class="thin ? 'sr-only' : 'truncate'">{{ trouble.text }}</span>
      </p>

      <NavRow v-for="i in main" :key="i.to" :item="i" :active="isActive(i.to)" :thin="thin" />
      <template v-for="g in groups" :key="g.title">
        <p v-if="!thin" class="px-2.5 pt-2 pb-0.5 text-xs font-semibold text-[#93a3b4]">
          {{ g.title }}
        </p>
        <div v-else class="mx-2 my-1.5 border-t border-white/10" />
        <NavRow v-for="i in g.items" :key="i.to" :item="i" :active="isActive(i.to)" :thin="thin" />
      </template>
    </nav>

    <div class="shrink-0 border-t border-white/8 px-2 pt-2 pb-1.5">
      <div :class="thin ? 'space-y-0.5' : 'grid grid-cols-3 gap-0.5'">
        <RouterLink
          v-for="i in system"
          :key="i.to"
          :to="i.to"
          :title="i.desc"
          :aria-current="isActive(i.to) ? 'page' : undefined"
          class="flex min-w-0 flex-col items-center gap-1 rounded-[10px] px-0.5 py-1.5 text-center text-[11.5px] leading-tight transition-colors"
          :class="
            isActive(i.to)
              ? 'bg-(--chat-own) text-white'
              : 'text-[#a9b7c5] hover:bg-white/7 hover:text-white'
          "
        >
          <component :is="i.icon" class="h-4.5 w-4.5 shrink-0" />
          <span :class="thin ? 'sr-only' : 'max-w-full truncate'">{{ i.label }}</span>
        </RouterLink>
      </div>
      <div class="mt-1 flex items-center gap-1" :class="thin ? 'justify-center' : 'pl-2'">
        <p v-if="!thin" class="min-w-0 flex-1 truncate text-xs text-[#93a3b4]">
          {{ authStore.user?.email || 'Admin' }}
        </p>
        <button
          type="button"
          class="icon-btn"
          :title="`Đăng xuất (${authStore.user?.email || 'Admin'})`"
          aria-label="Đăng xuất"
          @click="handleSignOut"
        >
          <LogOut class="h-4 w-4" />
        </button>
      </div>
    </div>
  </aside>

  <!-- Desktop Drag Resizer for Main Navigation Sidebar -->
  <PaneResizer
    v-model="layoutStore.navWidth"
    :min="176"
    :max="320"
    :default-width="LAYOUT_DEFAULTS.navWidth"
    :collapsed="layoutStore.navCollapsed"
    :collapsed-width="NAV_COLLAPSED_WIDTH"
    :collapse-threshold="125"
    :expand-threshold="140"
    tooltip="Kéo đổi rộng menu chính · Kéo sát trái để thu gọn icon · Nhấn đúp để mặc định"
    @collapse="layoutStore.navCollapsed = true"
    @expand="layoutStore.navCollapsed = false"
  />
</template>
