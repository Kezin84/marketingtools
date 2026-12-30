import { buildCsvContent, downloadCsv, downloadText } from '@/utils/csv';
import type { GroupPerson, GroupPlatform } from '@/utils/groupMembers';
import { formatDateTimeVN } from '@/utils/time';

export type MemberExportFormat = 'csv' | 'txt';

export interface MemberExportFilter {
  /** Bỏ trưởng nhóm / quản trị */
  excludeAdmins: boolean;
  /** Bỏ Bot (Telegram) */
  excludeBots: boolean;
  /** Bỏ chính nick của mình */
  excludeSelf: boolean;
  /** Bỏ bạn bè (Zalo) */
  excludeFriends: boolean;
  /** Chỉ lấy người có thông tin liên hệ trực tiếp (@username / SĐT) */
  onlyWithContact: boolean;
}

export const DEFAULT_EXPORT_FILTER: MemberExportFilter = {
  excludeAdmins: false,
  excludeBots: true,
  excludeSelf: true,
  excludeFriends: false,
  onlyWithContact: false,
};

export const PLATFORM_LABELS: Record<GroupPlatform, string> = {
  telegram: 'Telegram',
  messenger: 'Facebook',
  zalo: 'Zalo',
  instagram: 'Instagram',
  threads: 'Threads',
  whatsapp: 'WhatsApp',
};

const PLATFORM_SLUG: Record<GroupPlatform, string> = {
  telegram: 'telegram',
  messenger: 'messenger',
  zalo: 'zalo',
  instagram: 'instagram',
  threads: 'threads',
  whatsapp: 'whatsapp',
};

/** Tách mã nội bộ kiểu "@fb_12345:local" hoặc "@threads_12345:threads" ra phần mã sạch */
export function stripGhostId(raw: string): string {
  return /^@(?:fb|threads|whatsapp)_([^:]+):/.exec(raw)?.[1] || raw;
}

/** Mã người dùng sạch hiển thị trong file xuất */
export function cleanMemberUid(platform: GroupPlatform, p: GroupPerson): string {
  const uid = (p.uid || '').trim();
  if (uid) return uid;
  if (platform === 'telegram' || platform === 'zalo') return p.id;
  return stripGhostId(p.id);
}

/** @username không kèm dấu @ */
export function cleanMemberUsername(p: GroupPerson): string {
  return (p.username || '').trim().replace(/^@+/, '');
}

/** Số điện thoại (WhatsApp có thể suy từ mã nội bộ nếu là dãy số chuẩn) */
export function cleanMemberPhone(platform: GroupPlatform, p: GroupPerson): string {
  const raw = (p.phone || '').trim();
  if (raw) return raw.startsWith('+') ? raw : /^\d{8,15}$/.test(raw) ? `+${raw}` : raw;
  if (platform === 'whatsapp') {
    const stripped = stripGhostId(p.id);
    if (/^\d{8,15}$/.test(stripped)) return `+${stripped}`;
  }
  return '';
}

/** Liên kết trang cá nhân theo từng nền tảng (rỗng nếu không tạo được) */
export function memberProfileLink(platform: GroupPlatform, p: GroupPerson): string {
  const username = cleanMemberUsername(p);
  const uid = cleanMemberUid(platform, p);
  switch (platform) {
    case 'telegram':
      return username ? `https://t.me/${username}` : '';
    case 'messenger':
      if (username) return `https://facebook.com/${username}`;
      return /^\d{5,20}$/.test(uid) ? `https://facebook.com/${uid}` : '';
    case 'instagram':
      return username ? `https://instagram.com/${username}` : '';
    case 'threads':
      return username ? `https://threads.com/@${username}` : '';
    default:
      return '';
  }
}

export function memberRoleLabel(platform: GroupPlatform, p: GroupPerson): string {
  if (p.role === 'owner') return 'Trưởng nhóm';
  if (p.role === 'admin') return platform === 'zalo' ? 'Phó nhóm' : 'Quản trị';
  return 'Thành viên';
}

export function isBotMember(p: GroupPerson): boolean {
  return Boolean(p.bot || /bot$/i.test(cleanMemberUsername(p)));
}

/** Nền tảng có bộ lọc "chỉ lấy người có liên hệ" hay không, kèm nhãn hiển thị rõ */
export function contactFilterLabel(platform: GroupPlatform): string {
  switch (platform) {
    case 'telegram':
      return 'Chỉ lấy người có @username hoặc SĐT';
    case 'whatsapp':
      return 'Chỉ lấy người có số điện thoại';
    case 'instagram':
    case 'threads':
      return 'Chỉ lấy người có @username';
    default:
      return '';
  }
}

export function hasDirectContact(platform: GroupPlatform, p: GroupPerson): boolean {
  switch (platform) {
    case 'telegram':
      return Boolean(cleanMemberUsername(p) || cleanMemberPhone(platform, p));
    case 'whatsapp':
      return Boolean(cleanMemberPhone(platform, p));
    case 'instagram':
    case 'threads':
      return Boolean(cleanMemberUsername(p));
    case 'messenger':
      return Boolean(memberProfileLink(platform, p));
    case 'zalo':
      return Boolean(cleanMemberUid(platform, p));
  }
}

export function filterExportMembers(
  platform: GroupPlatform,
  members: GroupPerson[],
  filter: Partial<MemberExportFilter>
): GroupPerson[] {
  const f = { ...DEFAULT_EXPORT_FILTER, ...filter };
  return members.filter((m) => {
    if (f.excludeSelf && m.me) return false;
    if (f.excludeAdmins && (m.role === 'owner' || m.role === 'admin')) return false;
    if (f.excludeBots && platform === 'telegram' && isBotMember(m)) return false;
    if (f.excludeFriends && m.friend === true) return false;
    if (f.onlyWithContact && !hasDirectContact(platform, m)) return false;
    return true;
  });
}

function slugifyName(name: string): string {
  const ascii = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return ascii || 'nhom';
}

function vnDateSlug(now = Date.now()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(now));
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function buildExportFilename(
  platform: GroupPlatform,
  groupName: string,
  format: MemberExportFormat,
  now = Date.now()
): string {
  return `thanh-vien_${PLATFORM_SLUG[platform]}_${slugifyName(groupName)}_${vnDateSlug(now)}.${format}`;
}

/** Danh sách tên cột CSV theo từng nền tảng */
export function csvColumnsFor(platform: GroupPlatform): string[] {
  switch (platform) {
    case 'telegram':
      return [
        'STT',
        'Tên',
        'Username',
        'Link',
        'Số điện thoại',
        'UID',
        'Vai trò',
        'Chức danh',
        'Trạng thái',
        'Bot',
        'Nhóm',
        'Nền tảng',
        'Ngày xuất',
      ];
    case 'whatsapp':
      return ['STT', 'Tên', 'Số điện thoại', 'UID', 'Nhóm', 'Nền tảng', 'Ngày xuất'];
    case 'messenger':
      return [
        'STT',
        'Tên',
        'Facebook UID',
        'Username',
        'Link Facebook',
        'Nhóm',
        'Nền tảng',
        'Ngày xuất',
      ];
    case 'instagram':
      return [
        'STT',
        'Tên',
        'Username',
        'Link Instagram',
        'IG UID',
        'Nhóm',
        'Nền tảng',
        'Ngày xuất',
      ];
    case 'threads':
      return ['STT', 'Tên', 'Username', 'Link Threads', 'UID', 'Nhóm', 'Nền tảng', 'Ngày xuất'];
    case 'zalo':
      return ['STT', 'Tên', 'Vai trò', 'Bạn bè', 'Zalo UID', 'Nhóm', 'Nền tảng', 'Ngày xuất'];
  }
}

export function buildMembersCsvTable(
  platform: GroupPlatform,
  groupName: string,
  members: GroupPerson[],
  now = Date.now()
): { header: string[]; rows: string[][] } {
  const header = csvColumnsFor(platform);
  const platformName = PLATFORM_LABELS[platform];
  const exportedAt = formatDateTimeVN(now);

  const rows = members.map((m, idx) => {
    const stt = String(idx + 1);
    const name = m.name || '';
    const uid = cleanMemberUid(platform, m);
    const username = cleanMemberUsername(m);
    const phone = cleanMemberPhone(platform, m);
    const link = memberProfileLink(platform, m);

    switch (platform) {
      case 'telegram':
        return [
          stt,
          name,
          username ? `@${username}` : '',
          link,
          phone,
          uid,
          memberRoleLabel(platform, m),
          m.title || '',
          m.status || '',
          isBotMember(m) ? 'Có' : 'Không',
          groupName,
          platformName,
          exportedAt,
        ];
      case 'whatsapp':
        return [stt, name, phone, uid, groupName, platformName, exportedAt];
      case 'messenger':
        return [stt, name, uid, username ? `@${username}` : '', link, groupName, platformName, exportedAt];
      case 'instagram':
        return [stt, name, username ? `@${username}` : '', link, uid, groupName, platformName, exportedAt];
      case 'threads':
        return [stt, name, username ? `@${username}` : '', link, uid, groupName, platformName, exportedAt];
      case 'zalo':
        return [
          stt,
          name,
          memberRoleLabel(platform, m),
          m.friend === undefined ? '' : m.friend ? 'Có' : 'Không',
          uid,
          groupName,
          platformName,
          exportedAt,
        ];
    }
  });

  return { header, rows };
}

/** Một dòng TXT chuẩn có thể dán / tải thẳng vào mục Chào khách (trả null nếu thiếu định danh nhắn được) */
export function memberTxtLine(platform: GroupPlatform, p: GroupPerson): string | null {
  const safeName = (p.name || '').replace(/[\r\n,;|\t]+/g, ' ').trim();
  const suffix = safeName ? `, ${safeName}` : '';
  const username = cleanMemberUsername(p);
  const phone = cleanMemberPhone(platform, p);
  const link = memberProfileLink(platform, p);

  switch (platform) {
    case 'telegram':
    case 'instagram':
    case 'threads':
      return username ? `@${username}${suffix}` : null;
    case 'whatsapp':
      return phone ? `${phone}${suffix}` : null;
    case 'messenger':
      return link ? `${link}${suffix}` : null;
    case 'zalo': {
      const uid = cleanMemberUid(platform, p);
      return uid ? `${uid}${suffix}` : null;
    }
  }
}

export function buildMembersTxt(
  platform: GroupPlatform,
  members: GroupPerson[]
): { text: string; count: number; skipped: number } {
  const lines: string[] = [];
  let skipped = 0;
  for (const m of members) {
    const line = memberTxtLine(platform, m);
    if (line) lines.push(line);
    else skipped += 1;
  }
  return { text: lines.join('\r\n'), count: lines.length, skipped };
}

export function txtFormatHint(platform: GroupPlatform): string {
  switch (platform) {
    case 'telegram':
    case 'instagram':
    case 'threads':
      return 'Mỗi dòng "@username, Tên" — dán hoặc tải thẳng vào mục Chào khách.';
    case 'whatsapp':
      return 'Mỗi dòng "+84..., Tên" — dán hoặc tải thẳng vào mục Chào khách.';
    case 'messenger':
      return 'Mỗi dòng "https://facebook.com/..., Tên" — dán hoặc tải thẳng vào mục Chào khách.';
    case 'zalo':
      return 'Zalo không cung cấp SĐT nên mỗi dòng lưu "Zalo UID, Tên" để lưu trữ/đối chiếu.';
  }
}

export function exportGroupMembersFile(params: {
  platform: GroupPlatform;
  groupName: string;
  members: GroupPerson[];
  format: MemberExportFormat;
  now?: number;
}): { filename: string; count: number; skipped: number } {
  const now = params.now ?? Date.now();
  const filename = buildExportFilename(params.platform, params.groupName, params.format, now);
  if (params.format === 'csv') {
    const { header, rows } = buildMembersCsvTable(
      params.platform,
      params.groupName,
      params.members,
      now
    );
    downloadCsv(filename, header, rows);
    return { filename, count: rows.length, skipped: 0 };
  }
  const { text, count, skipped } = buildMembersTxt(params.platform, params.members);
  if (count > 0) downloadText(filename, text);
  return { filename, count, skipped };
}

export { buildCsvContent };
