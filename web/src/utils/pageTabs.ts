import { reactive } from 'vue';
import { aiReplyPath, platformBase, platformOf, type PlatformTab } from '@/utils/platform';

/** Hai trang cùng một việc được gộp thành một mục menu, chuyển qua lại bằng tab. */
export type TabPair = 'reply' | 'post';
interface PageTab {
  to: string;
  label: string;
}

const tabsOf = (pair: TabPair, at: PlatformTab): PageTab[] =>
  pair === 'reply'
    ? [
        { to: `${platformBase(at)}/auto-reply`, label: 'Theo mẫu' },
        { to: aiReplyPath(at), label: 'AI' },
      ]
    : [
        { to: '/composer', label: 'Soạn bài' },
        { to: '/scheduler', label: 'Lịch đã hẹn' },
      ];

/** Các tab của trang đang mở, null = trang không có tab */
export function pageTabs(path: string): { pair: TabPair; tabs: PageTab[] } | null {
  const at = platformOf(path);
  const pairs: TabPair[] = at === 'telegram' ? ['reply', 'post'] : ['reply'];
  for (const pair of pairs) {
    const tabs = tabsOf(pair, at);
    if (tabs.some((t) => t.to === path)) return { pair, tabs };
  }
  return null;
}

const KEY = 'telehub_page_tabs';
const readSaved = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {
    return {};
  }
};
/** Tab mở gần nhất, mỗi nền tảng nhớ riêng */
const lastTab = reactive<Record<string, string>>(readSaved());

export function rememberPageTab(path: string): void {
  const found = pageTabs(path);
  if (!found) return;
  lastTab[`${platformOf(path)}/${found.pair}`] = path;
  localStorage.setItem(KEY, JSON.stringify(lastTab));
}

/** Đường dẫn cho mục menu: tab mở gần nhất, chưa mở lần nào thì tab đầu */
export function tabPath(pair: TabPair, at: PlatformTab): string {
  const tabs = tabsOf(pair, at);
  const last = lastTab[`${at}/${pair}`];
  return tabs.find((t) => t.to === last)?.to ?? tabs[0]!.to;
}
