import { computed, type Component } from 'vue';
import { useRoute } from 'vue-router';
import {
  BookOpen,
  ClipboardList,
  Contact,
  Flag,
  GalleryVerticalEnd,
  Heart,
  Inbox,
  LayoutGrid,
  ListTodo,
  MessageCircle,
  MessageSquareHeart,
  MessageSquareText,
  Monitor,
  PenSquare,
  MonitorSmartphone,
  Radar,
  ScanSearch,
  Send,
  Settings,
  SlidersHorizontal,
  TrendingUp,
  UserPlus,
  UserRound,
  UserSearch,
  Workflow,
} from 'lucide-vue-next';
import { useAccountsStore } from '@/stores/accounts';
import { useAiReplyStore } from '@/stores/aiReply';
import { useBulkDmStore } from '@/stores/bulkDm';
import { useCrmStore } from '@/stores/crm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookBumpStore } from '@/stores/facebookBump';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useInboxStore } from '@/stores/inbox';
import { useMessengerStore } from '@/stores/messenger';
import { useMonitorStore } from '@/stores/monitor';
import { useOrdersStore } from '@/stores/orders';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useTodosStore } from '@/stores/todos';
import { usePlaybooksStore } from '@/stores/playbooks';
import { useSeedingStore } from '@/stores/seeding';
import { useSocialStore } from '@/stores/social';
import { useStoriesStore } from '@/stores/stories';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';
import { pageTabs, tabPath } from '@/utils/pageTabs';
import {
  aiSettingsPath,
  currentPlatform,
  platformBase,
  sharedPath,
  type PlatformTab,
} from '@/utils/platform';
import { SOCIALS } from '@/utils/socialApi';

/** todo: việc cần làm, run: đang chạy, wait: chờ mình duyệt, info: chỉ để biết */
export type NavTone = 'todo' | 'run' | 'wait' | 'info';
export interface NavItem {
  to: string;
  label: string;
  /** Một dòng giải thích, hiện ở bảng Thêm trên điện thoại */
  desc: string;
  icon: Component;
  count: number;
  tone: NavTone;
}
export interface NavGroup {
  title: string;
  items: NavItem[];
}

const item = (
  to: string,
  label: string,
  icon: Component,
  desc: string,
  count = 0,
  tone: NavTone = 'todo'
): NavItem => ({ to, label, icon, desc, count, tone });

/**
 * Menu của nền tảng đang xem và phần dùng chung.
 * Mỗi việc một tên, xếp cùng thứ tự ở mọi nền tảng; máy tính và điện thoại lấy chung ở đây.
 */
export function useNavMenu() {
  const route = useRoute();
  const accounts = useAccountsStore();
  const aiReply = useAiReplyStore();
  const bulkDm = useBulkDmStore();
  const crm = useCrmStore();
  const fb = useFacebookStore();
  const fbBump = useFacebookBumpStore();
  const fbComments = useFacebookCommentsStore();
  const fbPersonal = useFacebookPersonalStore();
  const inbox = useInboxStore();
  const messenger = useMessengerStore();
  const monitor = useMonitorStore();
  const orders = useOrdersStore();
  const pcBrowser = usePcBrowserStore();
  const todos = useTodosStore();
  const playbooks = usePlaybooksStore();
  const seeding = useSeedingStore();
  const stories = useStoriesStore();
  const zalo = useZaloStore();
  const zaloChat = useZaloChatStore();

  const at = computed<PlatformTab>(() => currentPlatform(route.path));

  /** Tin nhắn, thêm Bình luận nếu là Facebook */
  const main = computed<NavItem[]>(() => {
    const id = at.value;
    const chat = (to: string, n: number) => item(to, 'Tin nhắn', Inbox, 'Nhắn với khách', n);
    if (id === 'telegram') return [chat('/inbox', inbox.totalUnread)];
    if (id === 'zalo') return [chat('/zalo/chat', zaloChat.unreadCount)];
    if (id !== 'facebook') return [chat(`/${id}/chat`, useSocialStore(id).unreadCount)];
    return [
      chat('/facebook', fb.waitingCount + messenger.unreadCount),
      item(
        '/facebook/comments',
        'Bình luận',
        MessageCircle,
        'Trả lời bình luận dưới bài',
        fbComments.waitingCount
      ),
    ];
  });

  const care = computed<NavItem[]>(() => {
    const id = at.value;
    const base = platformBase(id);
    const tele = id === 'telegram';
    const on = tele ? inbox.autoReplyEnabledCount : 0;
    const drafts = aiReply.draftCount(id);
    return [
      item(
        `${base}/outreach`,
        'Nhắn hàng loạt',
        Send,
        'Gửi lời chào cho cả danh sách',
        tele ? bulkDm.runningCount : 0,
        'run'
      ),
      item(
        tabPath('reply', id),
        'Trả lời tự động',
        MessageSquareHeart,
        drafts
          ? `${drafts} tin AI soạn chờ duyệt`
          : on
            ? `Mẫu đang bật ${on}/${accounts.accounts.length} nick`
            : 'Trả lời theo mẫu hoặc bằng AI',
        drafts || on,
        drafts ? 'todo' : 'info'
      ),
      ...(tele
        ? [
            item(
              '/monitor',
              'Tìm khách trong nhóm',
              Radar,
              'Báo khi có người nhắc từ khoá của mình',
              monitor.unreadCount
            ),
          ]
        : []),
      ...(id === 'facebook'
        ? [
            item(
              '/facebook/people',
              'Tìm người, kết bạn',
              UserSearch,
              'Quét người từ bài viết, nhóm rồi mời kết bạn'
            ),
          ]
        : []),
      ...(id === 'zalo'
        ? [
            item('/zalo/friends', 'Kết bạn', UserPlus, 'Kết bạn theo số điện thoại'),
            item('/zalo/groups', 'Quét nhóm', ScanSearch, 'Lấy danh sách thành viên nhóm'),
          ]
        : []),
    ];
  });

  const posting = computed<NavItem[]>(() => {
    if (at.value === 'zalo') {
      return [item('/zalo/posts', 'Đăng bài', PenSquare, 'Đăng đồng loạt vào nhiều nhóm')];
    }
    if (at.value === 'facebook') {
      return [
        item('/facebook/posts', 'Đăng bài', PenSquare, 'Đăng lên Trang, nick và vào nhóm'),
        item('/facebook/stories', 'Đăng Story', GalleryVerticalEnd, 'Đăng Story và Reel'),
        item(
          '/facebook/bump',
          'Up bài',
          TrendingUp,
          'Bình luận cho bài đã đăng nổi lên lại',
          fbBump.dueCount
        ),
        item(
          '/facebook/roam',
          'Bình luận dạo',
          MessageSquareText,
          'Dán link hoặc chọn nhóm để điện thoại tự bình luận, thả cảm xúc'
        ),
      ];
    }
    if (at.value !== 'telegram') return [];
    return [
      item('/composer', 'Đăng bài', PenSquare, 'Đăng ngay hoặc hẹn lịch vào nhóm'),
      item(
        '/stories',
        'Đăng Story',
        GalleryVerticalEnd,
        'Một Story cho nhiều nick',
        stories.runningCount,
        'run'
      ),
      item(
        '/seeding',
        'Thả tim, bình luận',
        Heart,
        'Cho nhiều nick vào một bài viết',
        seeding.runningCount,
        'run'
      ),
      item(
        '/playbooks',
        'Chuỗi việc tự động',
        Workflow,
        'Làm lần lượt nhiều việc đã xếp sẵn',
        playbooks.attentionCount,
        playbooks.awaitingApprovalCount > 0 ? 'wait' : 'run'
      ),
    ];
  });

  const nicks = computed<NavItem[]>(() => {
    const id = at.value;
    if (id === 'facebook') {
      return [
        item(
          '/facebook/pages',
          'Trang & kết nối',
          Flag,
          `Đang bật ${fb.enabledPages.length} Trang`,
          fb.enabledPages.length,
          'info'
        ),
        item(
          '/facebook/personal',
          'Nick cá nhân',
          UserRound,
          `${fbPersonal.liveCount}/${fbPersonal.accounts.length} nick đang dùng được`,
          fbPersonal.accounts.length,
          'info'
        ),
      ];
    }
    const hint = 'Thêm nick, đăng nhập lại, proxy';
    if (id === 'telegram') {
      return [
        item('/accounts', 'Nick Telegram', UserRound, hint, accounts.accounts.length, 'info'),
      ];
    }
    if (id === 'zalo') {
      return [item('/zalo', 'Nick Zalo', UserRound, hint, zalo.accounts.length, 'info')];
    }
    const store = useSocialStore(id);
    return [
      item(`/${id}`, `Nick ${SOCIALS[id].name}`, UserRound, hint, store.accounts.length, 'info'),
    ];
  });

  /** Phần riêng của nền tảng đang xem */
  const groups = computed<NavGroup[]>(() =>
    [
      { title: 'Tìm và trả lời khách', items: care.value },
      { title: 'Đăng bài và tương tác', items: posting.value },
      { title: 'Nick', items: nicks.value },
    ].filter((g) => g.items.length > 0)
  );

  /** Khách, đơn và việc của mọi nền tảng */
  const shared = computed<NavItem[]>(() => [
    item('/split', 'Chia màn hình', LayoutGrid, 'Nhắn nhiều khách cùng lúc, mọi nền tảng'),
    item(
      sharedPath(route.path, 'customers'),
      'Khách hàng',
      Contact,
      'Khách đang ở bước nào, hôm nay cần nhắn ai',
      crm.dueCount
    ),
    item(
      sharedPath(route.path, 'orders'),
      'Đơn hàng',
      ClipboardList,
      'Hỏi NCC rồi báo lại khách',
      orders.todoCount
    ),
    item(
      sharedPath(route.path, 'todos'),
      'Việc cần làm',
      ListTodo,
      'Việc tự ghi, hẹn nhắc khách và đơn phải giao',
      todos.todayCount
    ),
    item(
      '/browser',
      'Trình duyệt ảo',
      Monitor,
      'Quản lý hồ sơ trình duyệt ảo, kho proxy và kịch bản trên máy tính',
      pcBrowser.activeCount + pcBrowser.manualCount,
      'run'
    ),
    item(
      '/pc-power',
      'Điều khiển máy tính',
      MonitorSmartphone,
      'Thấy và bấm màn hình máy tính từ xa, bật, cho ngủ, tắt máy'
    ),
  ]);
  const system = computed<NavItem[]>(() => [
    item(
      aiSettingsPath(route.path),
      'Cài đặt AI',
      SlidersHorizontal,
      'Model, khóa API và số token còn lại'
    ),
    item('/settings', 'Cài đặt', Settings, 'Thông báo, âm thanh, giao diện'),
    item('/guide', 'Hướng dẫn', BookOpen, 'Cài đặt, cập nhật và sửa lỗi'),
  ]);

  /** Trang nick của Zalo, Instagram... và tin nhắn Facebook là đường dẫn gốc nên phải khớp hẳn */
  const isActive = (to: string): boolean =>
    route.path === to ||
    // Share bài cũ vào nhóm mở từ trang Đăng bài
    (route.path === '/facebook/groups' && to === '/facebook/posts') ||
    // Hai tab cùng một mục menu
    pageTabs(route.path)?.tabs.some((t) => t.to === to) ||
    (to !== platformBase(at.value) && route.path.startsWith(`${to}/`));

  return { at, main, groups, shared, system, isActive };
}
