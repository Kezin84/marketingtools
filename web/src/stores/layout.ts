import { defineStore } from 'pinia';
import { ref, watch } from 'vue';

const STORAGE_KEY = 'telehub_desktop_layout_v1';

interface PersistedLayout {
  navCollapsed: boolean;
  navWidth: number;
  accountRailCompact: boolean;
  accountRailHidden: boolean;
  accountRailWidth: number;
  inboxListOpen: boolean;
  inboxListWidth: number;
  outreachRightOpen: boolean;
  outreachRightWidth: number;
}

export const LAYOUT_DEFAULTS: PersistedLayout = {
  navCollapsed: false,
  navWidth: 224,
  accountRailCompact: false,
  accountRailHidden: false,
  accountRailWidth: 240,
  inboxListOpen: true,
  inboxListWidth: 336,
  outreachRightOpen: true,
  outreachRightWidth: 420,
};

/** Độ rộng cột nick khi thu hẹp: ảnh và tên ngắn */
export const RAIL_NARROW = 88;

function clamp(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function loadPersisted(): PersistedLayout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...LAYOUT_DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<PersistedLayout>;
    return {
      navCollapsed: Boolean(parsed.navCollapsed ?? LAYOUT_DEFAULTS.navCollapsed),
      navWidth: clamp(parsed.navWidth, 176, 320, LAYOUT_DEFAULTS.navWidth),
      accountRailCompact: Boolean(parsed.accountRailCompact ?? LAYOUT_DEFAULTS.accountRailCompact),
      accountRailHidden: Boolean(parsed.accountRailHidden ?? LAYOUT_DEFAULTS.accountRailHidden),
      accountRailWidth: clamp(parsed.accountRailWidth, 172, 340, LAYOUT_DEFAULTS.accountRailWidth),
      inboxListOpen: parsed.inboxListOpen !== false,
      inboxListWidth: clamp(parsed.inboxListWidth, 240, 560, LAYOUT_DEFAULTS.inboxListWidth),
      outreachRightOpen: parsed.outreachRightOpen !== false,
      outreachRightWidth: clamp(
        parsed.outreachRightWidth,
        300,
        640,
        LAYOUT_DEFAULTS.outreachRightWidth
      ),
    };
  } catch {
    return { ...LAYOUT_DEFAULTS };
  }
}

export const useLayoutStore = defineStore('layout', () => {
  const initial = loadPersisted();

  // Main App Navigation Sidebar (PC)
  const navCollapsed = ref(initial.navCollapsed);
  const navWidth = ref(initial.navWidth);

  // Account Rail (shared across Inbox, Composer, Scheduler on PC)
  const accountRailCompact = ref(initial.accountRailCompact);
  const accountRailHidden = ref(initial.accountRailHidden);
  const accountRailWidth = ref(initial.accountRailWidth);

  // Middle List Panes (PC)
  const inboxListOpen = ref(initial.inboxListOpen);
  const inboxListWidth = ref(initial.inboxListWidth);

  const outreachRightOpen = ref(initial.outreachRightOpen);
  const outreachRightWidth = ref(initial.outreachRightWidth);

  /** Số cột nick đang có trên trang, bằng 0 thì ô chọn nền tảng lên đầu trang */
  const railCount = ref(0);
  /** Điện thoại đang mở phần chính của một trang thì thanh dưới nhường chỗ */
  const paneOpen = ref(false);
  /** Khung chat trên điện thoại đang trượt vào hoặc ra, thanh dưới nằm lại cùng danh sách */
  const chatSliding = ref(false);
  /** Trang tự đặt hàng tab (Theo mẫu, AI...) vào cột danh sách thì khung ngoài thôi hiện */
  const tabsInPage = ref(0);
  /** Bảng tin mới của mọi nền tảng, mở bằng cái chuông */
  const boardOpen = ref(false);

  // Active drag state (disables CSS width transition while dragging for 60fps smoothness)
  const isResizing = ref(false);

  // Reactive desktop media queries so inline widths NEVER affect mobile (< 1024px)
  const isDesktop = ref(
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );
  const isXl = ref(
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1280px)').matches : true
  );

  if (typeof window !== 'undefined') {
    const lgMq = window.matchMedia('(min-width: 1024px)');
    const xlMq = window.matchMedia('(min-width: 1280px)');
    lgMq.addEventListener('change', (e) => {
      isDesktop.value = e.matches;
    });
    xlMq.addEventListener('change', (e) => {
      isXl.value = e.matches;
    });
  }

  let saveTimer: number | null = null;
  function scheduleSave() {
    if (typeof window === 'undefined') return;
    if (saveTimer) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      const payload: PersistedLayout = {
        navCollapsed: navCollapsed.value,
        navWidth: navWidth.value,
        accountRailCompact: accountRailCompact.value,
        accountRailHidden: accountRailHidden.value,
        accountRailWidth: accountRailWidth.value,
        inboxListOpen: inboxListOpen.value,
        inboxListWidth: inboxListWidth.value,
        outreachRightOpen: outreachRightOpen.value,
        outreachRightWidth: outreachRightWidth.value,
      };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // Ignore storage quota issues
      }
    }, 150);
  }

  watch(
    [
      navCollapsed,
      navWidth,
      accountRailCompact,
      accountRailHidden,
      accountRailWidth,
      inboxListOpen,
      inboxListWidth,
      outreachRightOpen,
      outreachRightWidth,
    ],
    scheduleSave
  );

  function resetAll() {
    navCollapsed.value = LAYOUT_DEFAULTS.navCollapsed;
    navWidth.value = LAYOUT_DEFAULTS.navWidth;
    accountRailCompact.value = LAYOUT_DEFAULTS.accountRailCompact;
    accountRailHidden.value = LAYOUT_DEFAULTS.accountRailHidden;
    accountRailWidth.value = LAYOUT_DEFAULTS.accountRailWidth;
    inboxListOpen.value = LAYOUT_DEFAULTS.inboxListOpen;
    inboxListWidth.value = LAYOUT_DEFAULTS.inboxListWidth;
    outreachRightOpen.value = LAYOUT_DEFAULTS.outreachRightOpen;
    outreachRightWidth.value = LAYOUT_DEFAULTS.outreachRightWidth;
  }

  return {
    navCollapsed,
    navWidth,
    accountRailCompact,
    accountRailHidden,
    accountRailWidth,
    inboxListOpen,
    inboxListWidth,
    outreachRightOpen,
    outreachRightWidth,
    railCount,
    paneOpen,
    chatSliding,
    tabsInPage,
    boardOpen,
    isResizing,
    isDesktop,
    isXl,
    resetAll,
  };
});
