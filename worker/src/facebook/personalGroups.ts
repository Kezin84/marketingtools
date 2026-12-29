import { buildBrowserDocumentHeaders, personalHttpRequest } from './facebookHttp';
import {
  extractCookieHtmlSignals,
  fetchFacebookPageWithCookie,
  isCheckpointUrl,
  isLoginUrl,
} from './facebookPersonal';
import {
  getPersonalRecord,
  updatePersonalRecord,
  type PersonalAccountRecord,
} from './facebookPersonalStore';
import { getFacebookState, setPageProfileId } from './facebookStore';
import { exclusive, pageData, walk, type Obj } from './personalComments';
import { dig, errorOf, mutate, openPage, openSession } from './personalWeb';

/**
 * Đọc danh sách nhóm mà nick hoặc Trang đã tham gia, chỉ khi người dùng bấm. Trang "Nhóm của bạn" nhúng sẵn vài
 * nhóm đầu, phần còn lại phải gọi đúng lệnh lật trang mà trang web Facebook dùng khi cuộn xuống.
 */
export interface JoinedGroup {
  id: string;
  name: string;
  url: string;
}
export interface JoinedGroups {
  groups: JoinedGroup[];
  /** false = nick có thể còn nhóm khác chưa đọc được */
  complete: boolean;
  /** Vì sao chưa đủ */
  note: string;
}
interface PageInfo {
  cursor: string;
  more: boolean;
}

const GROUPS_URL = 'https://www.facebook.com/groups/joins/?nav_source=tab';
const READ_GAP_MS = 2 * 60_000;
const ROLE_GAP_MS = 30_000;
/** Web chờ worker tối đa 170 giây */
const BUDGET_MS = 110_000;
const MAX_PAGES = 40;
export const groupTiming = { minGap: 1_200, maxGap: 2_800 };

const busy = new Set<string>();
const readAt = new Map<string, number>();
/** Lệnh lật trang tìm được gần nhất, Facebook đổi thì tìm lại */
let pager: { name: string; docId: string } | null = null;

const rest = (): Promise<void> =>
  new Promise((resolve) =>
    setTimeout(resolve, groupTiming.minGap + Math.random() * (groupTiming.maxGap - groupTiming.minGap))
  );

function toGroup(o: Obj): JoinedGroup | null {
  if (o.__typename !== undefined && o.__typename !== 'Group') return null;
  // Nhóm gợi ý hoặc đang chờ duyệt thì chưa đăng được
  if (typeof o.viewer_join_state === 'string' && o.viewer_join_state !== 'MEMBER') return null;
  const { id, name, url } = o;
  if (typeof id !== 'string' || !/^\d+$/.test(id) || typeof name !== 'string' || !name.trim()) return null;
  const slug =
    typeof url === 'string' ? url.match(/^https:\/\/(?:[\w-]+\.)?facebook\.com\/groups\/([\w.-]+)/)?.[1] : '';
  return slug ? { id, name: name.trim(), url: `https://www.facebook.com/groups/${slug}/` } : null;
}

function readPageInfo(v: unknown): PageInfo | null {
  const more = dig(v, 'has_next_page');
  const cursor = dig(v, 'end_cursor');
  return typeof more === 'boolean' ? { more, cursor: typeof cursor === 'string' ? cursor : '' } : null;
}

/** Tách nhóm và vị trí trang kế tiếp từ dữ liệu của Facebook */
export function readGroups(roots: unknown[]): { groups: JoinedGroup[]; page: PageInfo | null } {
  const groups = new Map<string, JoinedGroup>();
  let page: PageInfo | null = null;
  walk(roots, (o) => {
    const g = toGroup(o);
    if (g) groups.set(g.id, g);
    // Vị trí trang nằm ngay trong danh sách, hoặc được gửi riêng thành một mẩu sau đó
    const info =
      readPageInfo(dig(o.tab_groups_list, 'page_info')) ||
      (Array.isArray(o.path) && o.path.includes('tab_groups_list')
        ? readPageInfo(dig(o.data, 'page_info'))
        : null);
    if (info) page = info;
  });
  return { groups: [...groups.values()], page };
}

/** Tham số mà trang đã dùng để lấy loạt nhóm đầu tiên */
function firstVariables(roots: unknown[]): Obj {
  let found: Obj = {};
  walk(roots, (o) => {
    const vars = o.variables;
    if (o.queryID && vars && typeof vars === 'object' && 'ordering' in vars) found = vars as Obj;
  });
  return found;
}

/** Tìm mã lệnh lật trang trong các tệp mã nguồn mà trang nhóm nạp. Không gửi cookie ra ngoài facebook.com. */
async function findPager(rec: PersonalAccountRecord, html: string, until: number): Promise<typeof pager> {
  const urls = [
    ...new Set(
      [...html.replaceAll('\\/', '/').matchAll(/https:\/\/static\.xx\.fbcdn\.net\/rsrc\.php\/[^"'\\ <>]+?\.js[^"'\\ <>]*/g)].map(
        (m) => m[0].replaceAll('&amp;', '&')
      )
    ),
  ];
  const headers = buildBrowserDocumentHeaders(rec.userAgent, {});
  let found: typeof pager = null;
  const next = async (): Promise<void> => {
    for (let url = urls.shift(); url && !found && Date.now() < until; url = urls.shift()) {
      try {
        const js = (
          await personalHttpRequest(url, { headers, proxy: rec.proxy, timeoutMs: 15_000 })
        ).body.toString('utf8');
        const m = js.match(
          /__d\("(\w*JoinedGroups\w*PaginationQuery)_facebookRelayOperation",\[\],\(?function\([^)]*\)\{[^}]*?exports="(\d+)"/
        );
        if (m) found = { name: m[1], docId: m[2] };
      } catch {
        // Hỏng một tệp thì tìm ở tệp khác
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, next));
  return found;
}

/** Trang kiểu mới có một hồ sơ riêng, mã khác với mã Trang. Chuyển sang Trang là chuyển sang hồ sơ này. */
export function findPageProfile(roots: unknown[], pageId: string): string {
  let found = '';
  walk(roots, (o) => {
    if (typeof o.id === 'string' && /^\d+$/.test(o.id) && dig(o.delegate_page, 'id') === pageId) found ||= o.id;
  });
  return found;
}

/** Facebook vẫn mở bằng nick, tức là nick không quản lý Trang */
class NotManagerError extends Error {}

function notePageRole(nickId: string, pageId: string, manages: boolean): void {
  const rec = getPersonalRecord(nickId);
  if (!rec) return;
  updatePersonalRecord(nickId, {
    pageRoles: { ...rec.pageRoles, [pageId]: { manages, at: Date.now() } },
  });
}

/**
 * Mở một trang với vai Trang. Chỉ thêm cookie i_user cho lần đọc này, cookie đã lưu của nick vẫn là nick chính.
 */
export async function openAsPage(
  nick: PersonalAccountRecord,
  pageId: string,
  url = GROUPS_URL
): Promise<{ rec: PersonalAccountRecord; html: string }> {
  const trySwitch = async (profileId: string) => {
    const base = getPersonalRecord(nick.id)?.cookie || nick.cookie;
    const res = await fetchFacebookPageWithCookie(
      url,
      `${base}; i_user=${profileId}`,
      nick.userAgent,
      nick.proxy
    );
    if (isCheckpointUrl(res.finalUrl)) {
      throw new Error('Facebook đòi xác minh nick. Mở Facebook trên điện thoại để xác minh rồi thử lại.');
    }
    if (res.sessionInvalidated || isLoginUrl(res.finalUrl)) {
      throw new Error('Nick đã bị đăng xuất, hãy dán cookie mới.');
    }
    if (res.cookieChanged && getPersonalRecord(nick.id)?.cookie === base) {
      const cookie = res.cookieHeader
        .split(/;\s*/)
        .filter((c) => c && !c.startsWith('i_user='))
        .join('; ');
      updatePersonalRecord(nick.id, { cookie, cookieUpdatedAt: Date.now() });
    }
    if (res.status !== 200) throw new Error(`Facebook trả mã ${res.status}`);
    const sig = extractCookieHtmlSignals(res.html);
    if (sig.userId !== profileId) return { ok: false as const, sig };
    notePageRole(nick.id, pageId, true);
    setPageProfileId(pageId, profileId);
    // Bỏ id để các lệnh sau dùng cookie này và không ghi đè cookie của nick
    return {
      ok: true as const,
      html: res.html,
      rec: {
        ...nick,
        id: '',
        uid: profileId,
        cookie: res.cookieHeader,
        fbDtsg: sig.fbDtsg,
        lsd: sig.lsd,
      },
    };
  };

  // Đã nhớ sẵn mã hồ sơ i_user của Trang thì chuyển thẳng, đỡ phải mở thêm trang Giới thiệu
  const cachedProfile = getFacebookState().pages.find((p) => p.id === pageId)?.profileId || '';
  let quickSigUserId = '';
  if (cachedProfile) {
    const quick = await trySwitch(cachedProfile);
    if (quick.ok) return { html: quick.html, rec: quick.rec };
    quickSigUserId = quick.sig.userId;
    await rest();
  }

  const about = await openPage(nick.id, `https://www.facebook.com/${pageId}`);
  const profileId = findPageProfile(pageData(about.html), pageId);
  if (!profileId) throw new Error('Không tìm được hồ sơ của Trang này. Có thể Trang chưa chuyển sang kiểu mới.');
  if (profileId === cachedProfile) {
    const text = 'Nick này không chuyển sang Trang được. Hãy chọn nick đang quản lý Trang.';
    if (quickSigUserId !== nick.uid) throw new Error(text);
    notePageRole(nick.id, pageId, false);
    throw new NotManagerError(text);
  }
  await rest();

  const switched = await trySwitch(profileId);
  if (!switched.ok) {
    const text = 'Nick này không chuyển sang Trang được. Hãy chọn nick đang quản lý Trang.';
    if (switched.sig.userId !== nick.uid) throw new Error(text);
    notePageRole(nick.id, pageId, false);
    throw new NotManagerError(text);
  }
  return { html: switched.html, rec: switched.rec };
}

/** Thử chuyển nick sang Trang để biết nick có quản lý Trang không. Không đăng hay đổi gì. */
export async function checkPageRole(id: string, pageId: string): Promise<void> {
  if (!getFacebookState().pages.some((p) => p.id === pageId)) throw new Error('Không tìm thấy Trang này');
  const known = getPersonalRecord(id);
  if (!known) throw new Error('Không tìm thấy nick cá nhân này');
  if (Date.now() - (known.pageRoles?.[pageId]?.at || 0) < ROLE_GAP_MS) return;
  await exclusive(id, async () => {
    const nick = await openSession(id);
    await rest();
    try {
      await openAsPage(nick, pageId, `https://www.facebook.com/${pageId}`);
    } catch (err) {
      if (!(err instanceof NotManagerError)) throw err;
    }
  });
}

export const readJoinedGroups = (id: string): Promise<JoinedGroups> => readGroupsOf(id, '');

/** id = nick đang quản lý Trang */
export async function readPageGroups(id: string, pageId: string): Promise<JoinedGroups> {
  if (!getFacebookState().pages.some((p) => p.id === pageId)) throw new Error('Không tìm thấy Trang này');
  return readGroupsOf(id, pageId);
}

async function readGroupsOf(id: string, pageId: string): Promise<JoinedGroups> {
  const key = `${id}:${pageId}`;
  const known = getPersonalRecord(id);
  if (!known) throw new Error('Không tìm thấy nick cá nhân này');
  if (!known.cookie) throw new Error('Nick này chưa có cookie nên không lấy được nhóm');
  if (busy.has(id)) throw new Error('Đang lấy nhóm của nick này, chờ một chút');
  const wait = (readAt.get(key) || 0) + READ_GAP_MS - Date.now();
  if (wait > 0) throw new Error(`Vừa lấy nhóm xong, chờ thêm ${Math.ceil(wait / 1000)} giây`);

  busy.add(id);
  const until = Date.now() + BUDGET_MS;
  try {
    const nick = await openSession(id);
    await rest();
    const { rec, html } = pageId
      ? await openAsPage(nick, pageId)
      : { rec: nick, html: (await openPage(id, GROUPS_URL)).html };
    readAt.set(key, Date.now());
    const roots = pageData(html);
    const first = readGroups(roots);
    const groups = new Map(first.groups.map((g) => [g.id, g]));
    if (groups.size === 0) {
      throw new Error(
        `Không thấy nhóm nào. ${pageId ? 'Trang' : 'Nick'} chưa vào nhóm nào, hoặc Facebook vừa đổi trang web.`
      );
    }
    const result = (note: string): JoinedGroups => ({
      groups: [...groups.values()],
      complete: !note,
      note,
    });

    let page = first.page;
    if (!page) return result('Facebook không cho biết còn nhóm nào nữa không.');
    if (!page.more) return result('');
    pager ??= await findPager(rec, html, until - 20_000);
    if (!pager) return result('Không tìm được lệnh lật trang của Facebook.');

    const variables = { count: 20, scale: 1, ...firstVariables(roots) };
    for (let i = 0; page.more; i++) {
      if (i >= MAX_PAGES || Date.now() > until) return result('Có quá nhiều nhóm nên dừng giữa chừng.');
      await rest();
      try {
        const { lines, res } = await mutate(rec, pager.name, pager.docId, { ...variables, cursor: page.cursor });
        const more = readGroups(lines);
        const before = groups.size;
        for (const g of more.groups) groups.set(g.id, g);
        if (!more.page || (more.page.more && (groups.size === before || more.page.cursor === page.cursor))) {
          throw new Error(errorOf(lines) || `Facebook trả lời khác thường (mã ${res.status}).`);
        }
        page = more.page;
      } catch (err) {
        // Có thể mã lệnh đã cũ, lần sau tìm lại
        pager = null;
        return result((err as Error).message);
      }
    }
    return result('');
  } finally {
    busy.delete(id);
  }
}
