export interface ParsedTargetEntry {
  rawInput: string;
  username: string;
  normalizedTarget: string;
  customName: string | null;
  topMsgId: number | null;
}

export interface InvalidTargetEntry {
  rawInput: string;
  reason: 'private_invite' | 'phone' | 'topic_link' | 'invalid';
  message: string;
}

export interface BulkTargetParseResult {
  valid: ParsedTargetEntry[];
  duplicates: string[];
  invalid: InvalidTargetEntry[];
}

const USERNAME_REGEX = /^[a-zA-Z][a-zA-Z0-9_]{3,31}$/;
const HEADER_WORDS = new Set([
  'username',
  'user',
  'link',
  'url',
  'telegram',
  'target',
  'nick',
  'handle',
  'account',
]);

function stripWrappingPunctuation(token: string): string {
  return token.trim().replace(/^[<("'`]+|[>)"'`.,;:!?]+$/g, '').trim();
}

function parseSingleToken(
  token: string,
  allowTopics: boolean
):
  | { ok: true; username: string; topMsgId: number | null }
  | { ok: false; reason: InvalidTargetEntry['reason']; message: string } {
  const clean = stripWrappingPunctuation(token);
  if (!clean) {
    return { ok: false, reason: 'invalid', message: 'Dòng trống' };
  }

  // Phone number directly (+8490...) or t.me/+84...
  if (/^\+?\d[\d\s\-().]{7,18}$/.test(clean)) {
    return {
      ok: false,
      reason: 'phone',
      message: 'Định dạng số điện thoại — Telegram không hỗ trợ nhắn lạnh trực tiếp qua SĐT chưa lưu danh bạ.',
    };
  }

  // Telegram URL (https://t.me/..., t.me/..., telegram.me/..., telegram.dog/...)
  const urlMatch = clean.match(
    /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\/([^\s?#]+)(?:[?#].*)?$/i
  );
  if (urlMatch) {
    const pathPart = urlMatch[1].replace(/\/+$/, '');
    const segments = pathPart.split('/').filter(Boolean);
    const firstSeg = segments[0] || '';

    if (firstSeg.startsWith('+')) {
      if (/^\+\d{7,16}$/.test(firstSeg)) {
        return {
          ok: false,
          reason: 'phone',
          message: 'Link theo số điện thoại (t.me/+SĐT) — chỉ hỗ trợ @username hoặc link công khai.',
        };
      }
      return {
        ok: false,
        reason: 'private_invite',
        message: 'Link mời nhóm kín (t.me/+...) — không phải tài khoản cá nhân để gửi DM.',
      };
    }

    if (firstSeg.toLowerCase() === 'joinchat') {
      return {
        ok: false,
        reason: 'private_invite',
        message: 'Link mời nhóm kín (joinchat) — không phải tài khoản cá nhân để gửi DM.',
      };
    }

    if (firstSeg.toLowerCase() === 'c') {
      return {
        ok: false,
        reason: 'private_invite',
        message: 'Link nội bộ nhóm kín (t.me/c/...) — không thể tra cứu bằng username công khai.',
      };
    }

    if (!USERNAME_REGEX.test(firstSeg)) {
      return {
        ok: false,
        reason: 'invalid',
        message: 'Username trong link Telegram không hợp lệ.',
      };
    }

    if (segments.length >= 2) {
      const maybeNum = Number(segments[1]);
      if (allowTopics && Number.isInteger(maybeNum) && maybeNum > 0) {
        return { ok: true, username: firstSeg, topMsgId: maybeNum };
      }
      return {
        ok: false,
        reason: 'topic_link',
        message: 'Link trỏ tới bài viết/chủ đề trong nhóm, không phải link nhắn riêng (DM) người dùng.',
      };
    }

    return { ok: true, username: firstSeg, topMsgId: null };
  }

  // Direct @username or username
  const strippedAt = clean.replace(/^@+/, '');
  if (USERNAME_REGEX.test(strippedAt)) {
    return { ok: true, username: strippedAt, topMsgId: null };
  }

  return {
    ok: false,
    reason: 'invalid',
    message: 'Không đúng định dạng @username hoặc link t.me/username.',
  };
}

function looksLikeTargetToken(val: string): boolean {
  const s = stripWrappingPunctuation(val);
  if (!s) return false;
  if (s.startsWith('@')) return true;
  if (/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\//i.test(s)) return true;
  if (USERNAME_REGEX.test(s)) return true;
  return false;
}

export function parseBulkTargetText(
  rawText: string,
  options?: { allowTopics?: boolean }
): BulkTargetParseResult {
  const allowTopics = Boolean(options?.allowTopics);
  const valid: ParsedTargetEntry[] = [];
  const duplicates: string[] = [];
  const invalid: InvalidTargetEntry[] = [];
  const seen = new Set<string>();

  const lines = String(rawText || '').split(/\r?\n/);

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx].trim();
    if (!rawLine) continue;

    // Skip obvious CSV header on the very first non-empty line
    if (lineIdx === 0) {
      const firstCell = rawLine.split(/[,;\t]/)[0].trim().toLowerCase().replace(/^["']|["']$/g, '');
      if (HEADER_WORDS.has(firstCell) && !rawLine.includes('@') && !rawLine.includes('t.me/')) {
        continue;
      }
    }

    // Check if line contains tab/comma/semicolon separated items
    const tabParts = rawLine.split('\t').map((s) => s.trim()).filter(Boolean);
    const commaParts =
      tabParts.length === 1 && (rawLine.includes(',') || rawLine.includes(';'))
        ? rawLine.split(/[,;]/).map((s) => s.trim()).filter(Boolean)
        : tabParts;

    // Decide whether commaParts is:
    // Case A: Multiple targets on one line (e.g. "@user1, @user2, t.me/user3")
    // Case B: CSV row "target, Display Name" (2 columns where col2 is a human name, NOT a target)
    let candidates: Array<{ token: string; customName: string | null; raw: string }> = [];

    if (commaParts.length >= 2) {
      const secondLooksLikeTarget =
        commaParts[1].startsWith('@') ||
        /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\//i.test(commaParts[1]) ||
        (commaParts.length > 2 && commaParts.every(looksLikeTargetToken));

      if (secondLooksLikeTarget) {
        candidates = commaParts.map((part) => ({
          token: part,
          customName: null,
          raw: part,
        }));
      } else {
        const cleanName = commaParts[1].replace(/^["']|["']$/g, '').trim();
        candidates = [
          {
            token: commaParts[0],
            customName: cleanName || null,
            raw: rawLine,
          },
        ];
      }
    } else {
      // Single column: may still have multiple space-separated @usernames / t.me links
      const spaceTokens = rawLine.split(/\s+/).filter(Boolean);
      if (spaceTokens.length > 1 && spaceTokens.every(looksLikeTargetToken)) {
        candidates = spaceTokens.map((tok) => ({
          token: tok,
          customName: null,
          raw: tok,
        }));
      } else {
        candidates = [{ token: rawLine, customName: null, raw: rawLine }];
      }
    }

    for (const c of candidates) {
      const parsed = parseSingleToken(c.token, allowTopics);
      if (!parsed.ok) {
        invalid.push({
          rawInput: c.raw,
          reason: parsed.reason,
          message: parsed.message,
        });
        continue;
      }

      const dedupeKey = allowTopics && parsed.topMsgId
        ? `${parsed.username.toLowerCase()}#${parsed.topMsgId}`
        : parsed.username.toLowerCase();

      if (seen.has(dedupeKey)) {
        duplicates.push(`@${parsed.username}`);
        continue;
      }
      seen.add(dedupeKey);

      valid.push({
        rawInput: c.raw,
        username: parsed.username,
        normalizedTarget: `@${parsed.username}`,
        customName: c.customName,
        topMsgId: parsed.topMsgId,
      });
    }
  }

  return { valid, duplicates, invalid };
}

/**
 * Detects if a single search box input is a Telegram @username or t.me link
 * (used in Inbox "Tìm chat" modal to open a brand-new 1-1 conversation directly).
 */
export function parseSingleTargetInput(
  raw: string
): { username: string; normalizedTarget: string } | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;

  // Require either leading @ OR a Telegram URL so normal Vietnamese search queries don't trigger falsely
  const isExplicit =
    clean.startsWith('@') ||
    /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me|telegram\.dog)\//i.test(clean);
  if (!isExplicit) return null;

  const parsed = parseSingleToken(clean, false);
  if (!parsed.ok) return null;
  return {
    username: parsed.username,
    normalizedTarget: `@${parsed.username}`,
  };
}

/**
 * Live preview helper for Outreach editor: resolves {ten}, {ten_ngan}, {username} and {A|B}
 * inside text nodes only, keeping Telegram HTML tags intact.
 */
export function personalizeHtmlPreview(
  html: string,
  vars: { fullName?: string; firstName?: string; username?: string } = {},
  pickIndex = 0
): string {
  const fullName = vars.fullName || 'Nguyễn Minh Anh';
  const firstName = vars.firstName || 'Minh Anh';
  const username = vars.username
    ? `@${vars.username.replace(/^@+/, '')}`
    : '@minhanh_demo';

  const parts = String(html || '').split(/(<[^>]+>)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      const withSpin = part.replace(/\{([^{}|]+\|[^{}]+)\}/g, (_m, group: string) => {
        const opts = group
          .split('|')
          .map((o) => o.trim())
          .filter(Boolean);
        if (opts.length === 0) return '';
        return opts[pickIndex % opts.length];
      });
      return withSpin
        .replace(/\{ten\}/gi, fullName)
        .replace(/\{ho_ten\}/gi, fullName)
        .replace(/\{ten_ngan\}/gi, firstName)
        .replace(/\{username\}/gi, username);
    })
    .join('');
}
