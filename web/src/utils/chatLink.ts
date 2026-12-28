import type { ChatPlatformId } from '@/utils/chatPlatform';

/** Link của các nền tảng mở được ngay trong SUPER SONAI: người, nhóm, bài trong kênh, bộ nhãn dán. */
export interface ChatLink {
  platform: 'telegram' | ChatPlatformId;
  /** person = người hoặc kênh công khai, inside = nhóm kín đã ở trong, invite = link mời, pack = bộ nhãn dán */
  kind: 'person' | 'inside' | 'invite' | 'pack';
  /** Tên, số điện thoại, mã nhóm hoặc mã link mời */
  to: string;
  /** Nhảy tới đúng tin này */
  message?: number;
  /** Chữ điền sẵn vào ô nhắn */
  text?: string;
  /** Tên hiện cho người dùng xem */
  label: string;
  url: string;
}
type Found = Omit<ChatLink, 'url' | 'platform'>;

const HOST = String.raw`(?:[\w-]+\.)*(?:t\.me|telegram\.(?:me|dog)|zalo\.me|m\.me|ig\.me|messenger\.com|facebook\.com|fb\.com|instagram\.com|threads\.(?:com|net)|wa\.me|whatsapp\.com)`;
/** Link có https:// hoặc viết tắt kiểu t.me/abc */
export const URL_PATTERN = new RegExp(
  String.raw`(https?:\/\/[^\s<>"']+|\b${HOST}\/[^\s<>"']+)`,
  'gi'
);

const isNum = (s = ''): boolean => /^\d+$/.test(s);
const isPhone = (s: string): boolean => /^\+?\d{8,15}$/.test(s);
const person = (to: string, label = to, more: Partial<Found> = {}): Found => ({
  kind: 'person',
  to,
  label,
  ...more,
});

// ---- Telegram ----
/** t.me/... nhưng không phải tên người, nhóm hay kênh */
const TG_WORDS =
  /^(share|proxy|socks|addtheme|addlist|setlanguage|bg|invoice|confirmphone|login|iv|contact|giftcode|nft|boost|call|newbot|auction|msg|url)$/i;
const TG_NAME = /^[a-z]\w{3,31}$/i;
/** Mở trò chơi, gọi nhóm, thêm bot vào nhóm: phải dùng app Telegram */
const TG_APP_ONLY =
  /^(startapp|startgroup|startchannel|boost|videochat|voicechat|livestream|game|story)$/;

function telegram(parts: string[], query: URLSearchParams): Found | null {
  if ([...query.keys()].some((k) => TG_APP_ONLY.test(k))) return null;
  const invite = (to: string): Found | null =>
    /^[\w-]{8,64}$/.test(to) ? { kind: 'invite', to, label: 'Link mời vào nhóm' } : null;
  if (parts[0] === 's') parts = parts.slice(1);
  const [a = '', b = '', c = '', d = ''] = parts;
  if (a.startsWith('+')) return isPhone(a) ? person(a) : invite(a.slice(1));
  if (a === 'joinchat') return invite(b);
  if (a === 'addstickers' || a === 'addemoji') {
    return /^\w{1,64}$/.test(b) ? { kind: 'pack', to: b, label: 'Bộ nhãn dán' } : null;
  }
  if (a === 'c' && isNum(b)) {
    return {
      kind: 'inside',
      to: `-100${b}`,
      label: 'Nhóm kín',
      message: Number(isNum(d) ? d : c) || undefined,
    };
  }
  const name = a.replace(/^@/, '');
  if (!TG_NAME.test(name) || TG_WORDS.test(name) || (b && !isNum(b))) return null;
  const start = query.get('start');
  return person(name, `@${name}`, {
    message: Number(isNum(c) ? c : b) || undefined,
    text: start ? `/start ${start}` : query.get('text') || undefined,
  });
}

/** Link tg:// mà app Telegram hay dùng */
function telegramApp(url: URL): Found | null {
  const q = url.searchParams;
  const what = (url.hostname || url.pathname.replace(/^\/+/, '')).toLowerCase();
  if (what === 'join') return telegram([`+${q.get('invite') || ''}`], new URLSearchParams());
  if (what === 'addstickers' || what === 'addemoji') return telegram([what, q.get('set') || ''], q);
  if (what === 'privatepost')
    return telegram(['c', q.get('channel') || '', q.get('post') || ''], q);
  if (what !== 'resolve') return null;
  const phone = q.get('phone');
  return telegram(
    phone ? [`+${phone.replace(/^\+/, '')}`] : [q.get('domain') || '', q.get('post') || ''],
    q
  );
}

// ---- Facebook ----
const FB_WORDS =
  /^(groups|events|pages|watch|marketplace|gaming|reels?|stories|story|photos?|videos?|share|sharer|hashtag|login|help|settings|notifications|messages|search|friends|permalink|dialog|plugins|business|ads|policies|privacy|media|legal|terms|l|r|j|ajax|composer|bookmarks|home|checkpoint|recover|games|fundraisers|live|new|download|about|desktop|features|rooms)(\.php)?$/i;
const FB_NAME = /^[a-z0-9.]{3,60}$/i;

function facebook(parts: string[], query: URLSearchParams): Found | null {
  if (parts[0] === 'messages') parts = parts.slice(1);
  if (parts[0] === 'e2ee') parts = parts.slice(1);
  const [a = '', b = '', c = ''] = parts;
  if (a === 't') return /^[1-9]\d{3,19}$/.test(b) ? person(b, 'Cuộc trò chuyện Messenger') : null;
  if (a === 'profile.php') {
    const uid = query.get('id') || '';
    // Có thêm mã bài viết thì đó là link bài, không phải link người
    return isNum(uid) && !query.has('story_fbid') ? person(uid, 'Trang cá nhân Facebook') : null;
  }
  if (a === 'people') return isNum(c) ? person(c, b.replace(/-/g, ' ')) : null;
  return !b && FB_NAME.test(a) && !FB_WORDS.test(a) ? person(a) : null;
}

// ---- Instagram, Threads ----
const SOCIAL_WORDS =
  /^(p|reels?|stories|explore|direct|accounts|tv|about|legal|developer|share|web|api|search|login|messages|m|s|t|privacy|download)$/i;
function social(parts: string[]): Found | null {
  const [a = '', b = ''] = parts;
  const name = a.replace(/^@/, '').toLowerCase();
  return !b && /^[a-z0-9._]{1,30}$/.test(name) && !SOCIAL_WORDS.test(name)
    ? person(name, `@${name}`)
    : null;
}

// ---- WhatsApp ----
function whatsapp(host: string, parts: string[], query: URLSearchParams): Found | null {
  const [a = '', b = ''] = parts;
  if (host === 'chat.whatsapp.com') {
    const code = a === 'invite' ? b : a;
    return /^[\w-]{10,64}$/.test(code)
      ? { kind: 'invite', to: code, label: 'Link mời vào nhóm' }
      : null;
  }
  const phone = (a === 'send' ? query.get('phone') || '' : host === 'wa.me' ? a : '').replace(
    /\D/g,
    ''
  );
  return isPhone(phone)
    ? person(`+${phone}`, `+${phone}`, { text: query.get('text') || undefined })
    : null;
}

// ---- Zalo ----
function zalo(parts: string[]): Found | null {
  const [a = '', b = ''] = parts;
  if (a === 'g') {
    return /^[\w-]{4,64}$/.test(b) ? { kind: 'invite', to: b, label: 'Link mời vào nhóm' } : null;
  }
  // Mã dài hơn số điện thoại là trang Zalo OA, nick cá nhân không mở được
  return !b && /^\+?\d{9,12}$/.test(a) ? person(a) : null;
}

const RULES: Array<
  [
    RegExp,
    ChatLink['platform'],
    (host: string, parts: string[], q: URLSearchParams) => Found | null,
  ]
> = [
  [/^(t\.me|telegram\.me|telegram\.dog)$/, 'telegram', (_h, p, q) => telegram(p, q)],
  [/^zalo\.me$/, 'zalo', (_h, p) => zalo(p)],
  [
    /^(m\.me|((m|web|mbasic|touch)\.)?(facebook|messenger|fb)\.com)$/,
    'messenger',
    (_h, p, q) => facebook(p, q),
  ],
  [/^ig\.me$/, 'instagram', (_h, p) => (p[0] === 'm' ? social(p.slice(1)) : null)],
  [/^instagram\.com$/, 'instagram', (_h, p) => social(p)],
  [/^threads\.(com|net)$/, 'threads', (_h, p) => social(p)],
  [/^(wa\.me|(api|web|chat)\.whatsapp\.com)$/, 'whatsapp', whatsapp],
];

/** null = không phải link mở được trong SUPER SONAI, để trình duyệt mở như thường */
export function readChatLink(raw: string): ChatLink | null {
  let url: URL;
  try {
    url = new URL(withScheme(raw));
  } catch {
    return null;
  }
  if (url.protocol === 'tg:') {
    const found = telegramApp(url);
    return found && { ...found, platform: 'telegram', url: url.href };
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  let host = url.hostname.toLowerCase().replace(/^www\./, '');
  let parts: string[];
  try {
    parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  // tenkenh.t.me cũng là t.me/tenkenh
  const sub = /^(\w{4,32})\.t\.me$/.exec(host);
  if (sub) [host, parts] = ['t.me', [sub[1], ...parts]];
  // Link facebook hay bọc link khác bên trong
  if (/^lm?\.(facebook|instagram|threads)\.com$/.test(host) || host === 'l.messenger.com') {
    const inner = url.searchParams.get('u');
    return inner && !/^https?:\/\/lm?\./i.test(inner) ? readChatLink(inner) : null;
  }
  for (const [match, platform, read] of RULES) {
    if (!match.test(host)) continue;
    const found = parts.length ? read(host, parts, url.searchParams) : null;
    return found && { ...found, platform, url: url.href };
  }
  return null;
}

/** t.me/abc thành https://t.me/abc */
export const withScheme = (raw: string): string => {
  const text = raw.trim();
  return /^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`;
};

/** Gắn vào thẻ a để biết bấm vào thì mở trong SUPER SONAI */
export const chatLinkAttr = (url: string): string =>
  readChatLink(url) ? ' data-in-app title="Mở trong SUPER SONAI"' : '';
