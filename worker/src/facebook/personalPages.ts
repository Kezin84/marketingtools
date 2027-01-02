import {
  getPersonalRecord,
  listPersonalRecords,
  updatePersonalRecord,
  type PersonalAccountRecord,
} from './facebookPersonalStore';
import { getFacebookState, mergeCookiePages } from './facebookStore';
import { exclusive, pageData, walk, type Obj } from './personalComments';
import { dig, openPage, openSession } from './personalWeb';

/**
 * Đọc danh sách Trang Facebook mà một nick cá nhân đang quản lý, chỉ dùng cookie của nick.
 * Lấy từ dữ liệu nhúng sẵn trong trang "Trang của bạn" và bộ chuyển hồ sơ, không đoán mã lệnh nội bộ.
 */
export interface ManagedPage {
  /** Mã Trang gốc (delegate_page.id nếu có), dùng để gộp chung với Trang API */
  id: string;
  /** Mã hồ sơ kiểu mới dùng cho cookie i_user, rỗng = Trang kiểu cũ */
  profileId: string;
  name: string;
}

export interface ImportedNickPages {
  found: number;
  added: number;
  pages: ManagedPage[];
}

const YOUR_PAGES_URL = 'https://www.facebook.com/pages/?category=your_pages';
const HOME_URL = 'https://www.facebook.com/';

export const pageReadTiming = { minGap: 1_200, maxGap: 2_800, cooldownMs: 30_000 };

const readAt = new Map<string, number>();

const rest = (): Promise<void> =>
  new Promise((resolve) =>
    setTimeout(
      resolve,
      pageReadTiming.minGap + Math.random() * (pageReadTiming.maxGap - pageReadTiming.minGap)
    )
  );

const isNumericId = (v: unknown): v is string => typeof v === 'string' && /^\d{5,25}$/.test(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

const SWITCHER_KEYS = [
  'profile_switcher_eligible_profiles',
  'profile_switcher_profiles',
  'additional_profiles',
  'switcher_accounts',
] as const;

const YOUR_PAGE_KEYS = [
  'admined_pages',
  'pages_you_manage',
  'your_pages',
  'managed_pages',
  'all_pages',
  'owned_pages',
  'business_pages',
  'page_list',
] as const;

function itemsOf(container: unknown): Obj[] {
  if (Array.isArray(container)) return container.filter(isObj);
  if (!isObj(container)) return [];
  const out: Obj[] = [];
  if (Array.isArray(container.edges)) {
    for (const edge of container.edges) {
      if (isObj(edge) && isObj(edge.node)) out.push(edge.node);
      else if (isObj(edge)) out.push(edge);
    }
  }
  if (Array.isArray(container.nodes)) {
    for (const node of container.nodes) if (isObj(node)) out.push(node);
  }
  return out;
}

/**
 * Tách danh sách Trang mà nick quản lý từ các khối JSON của trang "Trang của bạn" và trang chủ.
 * Tách riêng hai nguồn để không lẫn Trang người lạ xuất hiện trên bảng tin trang chủ.
 */
export function readManagedPages(
  yourPagesRoots: unknown[],
  nickUid: string,
  homeRoots: unknown[] = []
): ManagedPage[] {
  const allRoots = [...yourPagesRoots, ...homeRoots];
  const profileToPage = new Map<string, { pageId: string; name: string }>();
  const pageToProfile = new Map<string, string>();

  // Vòng 1: lập bảng đối chiếu giữa mã hồ sơ kiểu mới (i_user) và mã Trang gốc (delegate_page.id)
  walk(allRoots, (o) => {
    const rawId = o.id;
    const delegateId = dig(o.delegate_page, 'id');
    if (isNumericId(rawId) && isNumericId(delegateId) && rawId !== nickUid && delegateId !== nickUid) {
      const name = str(o.name) || str(dig(o.delegate_page, 'name'));
      const old = profileToPage.get(rawId);
      profileToPage.set(rawId, { pageId: delegateId, name: old?.name || name });
      if (!pageToProfile.has(delegateId)) pageToProfile.set(delegateId, rawId);
    }
    const plusId = o.profile_plus_id ?? o.additional_profile_id ?? dig(o.additional_profile, 'id');
    if (isNumericId(rawId) && isNumericId(plusId) && rawId !== nickUid && plusId !== nickUid) {
      const name = str(o.name) || str(dig(o.additional_profile, 'name'));
      const old = profileToPage.get(plusId);
      profileToPage.set(plusId, { pageId: rawId, name: old?.name || name });
      if (!pageToProfile.has(rawId)) pageToProfile.set(rawId, plusId);
    }
  });

  const byId = new Map<string, ManagedPage>();
  const byProfile = new Map<string, string>();

  const put = (rawId: string, rawProfileId: string, rawName: string): void => {
    const name = rawName.trim();
    if (!name || !isNumericId(rawId) || rawId === nickUid) return;
    let id = rawId;
    let profileId = isNumericId(rawProfileId) && rawProfileId !== nickUid ? rawProfileId : '';

    // Nếu rawId thực ra là mã hồ sơ kiểu mới và ta đã biết mã Trang gốc tương ứng thì quy về mã Trang gốc
    const mapped = profileToPage.get(id);
    if (mapped) {
      profileId ||= id;
      id = mapped.pageId;
    }
    if (!profileId) {
      const knownProfile = pageToProfile.get(id);
      if (knownProfile) profileId = knownProfile;
    }

    // Gộp nếu trước đó đã thêm cùng Trang nhưng dưới mã hồ sơ
    if (profileId && byProfile.has(profileId)) {
      const prevKey = byProfile.get(profileId)!;
      const prev = byId.get(prevKey);
      if (prev && prevKey !== id) {
        // Ưu tiên bản có id != profileId (đã biết mã Trang gốc)
        const prevHasDelegate = prev.id !== prev.profileId;
        const nextHasDelegate = id !== profileId;
        if (nextHasDelegate && !prevHasDelegate) {
          byId.delete(prevKey);
          byId.set(id, { id, profileId, name: name || prev.name });
          byProfile.set(profileId, id);
          return;
        }
        byId.set(prevKey, { ...prev, name: prev.name || name });
        return;
      }
    }

    const old = byId.get(id);
    const merged: ManagedPage = {
      id,
      profileId: profileId || old?.profileId || '',
      name: old?.name || name,
    };
    byId.set(id, merged);
    if (merged.profileId) byProfile.set(merged.profileId, id);
  };

  const readNode = (item: Obj, mode: 'switcher' | 'additional' | 'your-pages'): void => {
    const profile = isObj(item.profile)
      ? item.profile
      : isObj(item.page)
        ? item.page
        : isObj(item.account)
          ? item.account
          : item;
    const rawId = profile.id ?? item.id;
    if (!isNumericId(rawId) || rawId === nickUid) return;

    const delegateId = dig(profile.delegate_page, 'id') ?? dig(item.delegate_page, 'id');
    const explicitPageId = profile.page_id ?? item.page_id;
    const plusId =
      profile.profile_plus_id ??
      profile.additional_profile_id ??
      dig(profile.additional_profile, 'id');
    const typeName = str(profile.__typename || item.__typename);
    const kindText = str(profile.profile_type || item.profile_type || profile.account_type);
    const name =
      str(profile.name) ||
      str(item.name) ||
      str(dig(profile.delegate_page, 'name')) ||
      profileToPage.get(rawId)?.name ||
      '';

    if (mode !== 'your-pages') {
      const explicitlyPersonal =
        (profile.is_additional_profile_plus === false ||
          profile.is_profile_plus === false ||
          /^(personal|user|additional_profile)$/i.test(kindText)) &&
        !isNumericId(delegateId) &&
        typeName !== 'Page';
      if (explicitlyPersonal) return;

      const isKnownPage =
        isNumericId(delegateId) ||
        isNumericId(explicitPageId) ||
        typeName === 'Page' ||
        profile.is_profile_plus === true ||
        profile.is_additional_profile_plus === true ||
        item.is_profile_plus === true ||
        /page/i.test(kindText) ||
        profileToPage.has(rawId) ||
        Boolean(str(profile.category_name));
      // Trong additional_profiles có thể lẫn trang cá nhân phụ nên bắt buộc phải có dấu hiệu Trang
      if (!isKnownPage && (mode === 'additional' || !('profile' in item))) return;
    }

    if (isNumericId(delegateId)) {
      put(delegateId, rawId, name);
    } else if (isNumericId(explicitPageId)) {
      put(explicitPageId, rawId, name);
    } else if (typeName === 'Page') {
      put(rawId, isNumericId(plusId) ? plusId : '', name);
    } else {
      put(rawId, rawId, name);
    }
  };

  // Vòng 2: đọc bộ chuyển hồ sơ trên cả hai trang (chỉ chứa tài khoản nick chuyển sang được)
  walk(allRoots, (o) => {
    for (const key of SWITCHER_KEYS) {
      if (!(key in o)) continue;
      const mode = key === 'additional_profiles' ? 'additional' : 'switcher';
      for (const item of itemsOf(o[key])) {
        readNode(item, mode);
      }
    }
  });

  // Vòng 3: đọc danh sách Trang quản lý trên trang "Trang của bạn"
  walk(yourPagesRoots, (o) => {
    for (const key of YOUR_PAGE_KEYS) {
      if (!(key in o)) continue;
      for (const item of itemsOf(o[key])) {
        readNode(item, 'your-pages');
      }
    }
    const rawId = o.id;
    const delegateId = dig(o.delegate_page, 'id');
    if (isNumericId(rawId) && isNumericId(delegateId) && rawId !== nickUid && delegateId !== nickUid) {
      const name = str(o.name) || str(dig(o.delegate_page, 'name'));
      if (name) put(delegateId, rawId, name);
    }
    if (
      o.__typename === 'Page' &&
      isNumericId(rawId) &&
      rawId !== nickUid &&
      (o.viewer_is_admin === true ||
        o.is_viewer_admin === true ||
        o.can_viewer_promote === true ||
        (Array.isArray(o.viewer_profile_permissions) && o.viewer_profile_permissions.length > 0))
    ) {
      const plusId = o.profile_plus_id ?? o.additional_profile_id ?? dig(o.additional_profile, 'id');
      put(rawId, isNumericId(plusId) ? plusId : '', str(o.name));
    }
  });

  return [...byId.values()];
}

/** Quét các Trang mà một nick cá nhân đang quản lý, gộp vào danh sách Trang chung và lưu quyền quản lý. */
export async function importPagesFromNick(nickId: string): Promise<ImportedNickPages> {
  const known = getPersonalRecord(nickId);
  if (!known) throw new Error('Không tìm thấy nick cá nhân này');
  if (!known.cookie) throw new Error('Nick này chưa có cookie nên không lấy được danh sách Trang');
  const waitMs = (readAt.get(nickId) || 0) + pageReadTiming.cooldownMs - Date.now();
  if (waitMs > 0) {
    throw new Error(`Vừa lấy Trang của nick này xong, chờ thêm ${Math.ceil(waitMs / 1000)} giây`);
  }

  return exclusive(nickId, async () => {
    const nick = await openSession(nickId);
    await rest();
    const yourPages = await openPage(nickId, YOUR_PAGES_URL);
    const yourPagesRoots = pageData(yourPages.html);
    let pages = readManagedPages(yourPagesRoots, nick.uid);

    // Nếu trang "Trang của bạn" chưa trả đủ hoặc còn Trang thiếu mã hồ sơ i_user thì đọc thêm bộ chuyển hồ sơ ở trang chủ
    if (pages.length === 0 || pages.some((p) => !p.profileId)) {
      await rest();
      const home = await openPage(nickId, HOME_URL);
      pages = readManagedPages(yourPagesRoots, nick.uid, pageData(home.html));
    }
    readAt.set(nickId, Date.now());

    if (pages.length === 0) {
      return { found: 0, added: 0, pages: [] };
    }

    const { added, mergedIds } = mergeCookiePages(nickId, pages);
    const current = getPersonalRecord(nickId);
    if (current) {
      const now = Date.now();
      const nextRoles = { ...current.pageRoles };
      for (const id of mergedIds) nextRoles[id] = { manages: true, at: now };
      updatePersonalRecord(nickId, { pageRoles: nextRoles });
    }
    return { found: pages.length, added, pages };
  });
}

/** Tìm nick cá nhân có cookie quản lý Trang này (ưu tiên nick đang sống). */
export function findCookieNickForPage(pageId: string): PersonalAccountRecord | null {
  const page = getFacebookState().pages.find((p) => p.id === pageId);
  const viaIds = page?.viaNickIds || [];
  const viaNicks = viaIds
    .map((id) => getPersonalRecord(id))
    .filter((r): r is PersonalAccountRecord => Boolean(r?.cookie));
  const bestVia = viaNicks.find((r) => r.status === 'live') || viaNicks[0];
  if (bestVia) return bestVia;

  const roleNicks = listPersonalRecords().filter(
    (r) => Boolean(r.cookie) && r.pageRoles?.[pageId]?.manages === true
  );
  return roleNicks.find((r) => r.status === 'live') || roleNicks[0] || null;
}

/** Các nick cá nhân có cookie còn đăng nhập đang quản lý Trang này (ưu tiên nick gắn trực tiếp). */
export function findLiveCookieNicksForPage(pageId: string): PersonalAccountRecord[] {
  const page = getFacebookState().pages.find((p) => p.id === pageId);
  const seen = new Set<string>();
  const out: PersonalAccountRecord[] = [];
  const push = (r: PersonalAccountRecord | undefined) => {
    if (!r || seen.has(r.id) || !r.cookie || r.status !== 'live') return;
    if (r.pageRoles?.[pageId]?.manages === false) return;
    seen.add(r.id);
    out.push(r);
  };
  for (const id of page?.viaNickIds || []) push(getPersonalRecord(id));
  for (const r of listPersonalRecords()) {
    if (r.pageRoles?.[pageId]?.manages === true) push(r);
  }
  return out;
}

export const hasPageCookie = (pageId: string): boolean => Boolean(findCookieNickForPage(pageId));

export function requireCookieNickForPage(pageId: string): PersonalAccountRecord {
  const nick = findCookieNickForPage(pageId);
  if (!nick) {
    throw new Error('Trang này chưa có nick cá nhân có cookie quản lý. Hãy lấy Trang từ nick cookie trước.');
  }
  return nick;
}
