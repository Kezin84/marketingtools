import crypto from 'node:crypto';
import type { Page } from 'playwright-core';

export interface ScannedFbPost {
  dedupeKey: string;
  otherKeys: string[];
  author: string;
  groupName: string;
  text: string;
  postUrl: string;
  matchedKeywords: string[];
}

export interface KeywordScanOptions {
  includeKeywords: string[];
  excludeKeywords: string[];
  ignoreSponsored: boolean;
  autoExpandSeeMore: boolean;
  minTextLength: number;
}

/** Chuẩn hóa tiếng Việt không dấu + chữ thường để so khớp từ khóa linh hoạt */
export function foldVietnamese(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitKeywordList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x || '').trim()).filter(Boolean);
  }
  const text = String(raw || '');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[\r\n,;]+/)) {
    const clean = part.trim();
    if (!clean) continue;
    const folded = foldVietnamese(clean);
    if (!folded || seen.has(folded)) continue;
    seen.add(folded);
    out.push(clean);
  }
  return out;
}

interface WordToken {
  /** Chữ có dấu, dấu thanh đưa về cuối để "hòa" và "hoà" là một */
  exact: string;
  /** Chữ không dấu */
  plain: string;
  /** Cả dòng gõ không dấu thì mới được so theo chữ không dấu */
  loose: boolean;
}

const TONE_MARKS = /[\u0300\u0301\u0303\u0309\u0323]/g;

function tokenizeWords(raw: string): WordToken[] {
  const out: WordToken[] = [];
  for (const line of raw.split(/[\r\n]+/)) {
    const words = line.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    const lineTokens = words.map((w) => {
      const nfd = w.normalize('NFD');
      return {
        exact: nfd.replace(TONE_MARKS, '') + (nfd.match(TONE_MARKS) || []).sort().join(''),
        plain: foldVietnamese(w),
      };
    });
    const loose = lineTokens.every((t) => t.exact === t.plain);
    for (const t of lineTokens) out.push({ ...t, loose });
  }
  return out;
}

/**
 * So theo từng từ trọn vẹn: "bán sỉ" không dính "bạn sinh viên", "cần mua" không dính "căn mua".
 * Bài hoặc từ khóa gõ không dấu thì so theo chữ không dấu.
 */
function containsPhrase(text: WordToken[], phrase: WordToken[]): boolean {
  if (phrase.length === 0) return false;
  for (let i = 0; i + phrase.length <= text.length; i++) {
    const ok = phrase.every((p, j) => {
      const t = text[i + j]!;
      return t.exact === p.exact || ((t.loose || p.loose) && t.plain === p.plain);
    });
    if (ok) return true;
  }
  return false;
}

/** Kiểm tra văn bản có khớp danh sách từ khóa cần có và không dính từ loại trừ */
export function matchPostKeywords(
  text: string,
  includeKeywords: string[],
  excludeKeywords: string[]
): string[] {
  const words = tokenizeWords(text);
  if (!words.length) return [];
  if (excludeKeywords.some((k) => containsPhrase(words, tokenizeWords(k)))) return [];
  return includeKeywords.filter((k) => containsPhrase(words, tokenizeWords(k)));
}

function normalizeFbPostUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl, 'https://www.facebook.com');
    if (!u.hostname.includes('facebook.com')) return '';
    // Giữ lại các tham số định danh bài viết, bỏ tracking rác (__cft__, __tn__, ref...)
    const keep = new URLSearchParams();
    for (const k of ['story_fbid', 'id', 'fbid', 'v', 'multi_permalinks']) {
      const val = u.searchParams.get(k);
      if (val) keep.set(k, val);
    }
    const qs = keep.toString();
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}${qs ? `?${qs}` : ''}`;
  } catch {
    return '';
  }
}

export function buildPostDedupeKey(postUrl: string, author: string, text: string): string {
  const cleanUrl = normalizeFbPostUrl(postUrl);
  if (
    cleanUrl &&
    /\/(posts|permalink|videos|reel|watch|photo)\/|story_fbid=|multi_permalinks=/i.test(cleanUrl)
  ) {
    return `url:${cleanUrl.toLowerCase()}`;
  }
  const fp = `${foldVietnamese(author)}|${foldVietnamese(text).slice(0, 180)}`;
  const hash = crypto.createHash('sha1').update(fp).digest('hex').slice(0, 16);
  return `txt:${hash}`;
}

interface RawExtractedArticle {
  domIndex: number;
  author: string;
  groupName: string;
  text: string;
  postUrl: string;
  sponsored: boolean;
  hasSeeMore: boolean;
  seeMorePoint: { x: number; y: number } | null;
  timeHoverPoint: { x: number; y: number } | null;
}

async function extractVisibleArticles(page: Page): Promise<RawExtractedArticle[]> {
  return page
    .evaluate(() => {
      const vh = window.innerHeight || 720;
      const pageTitle = document.querySelector<HTMLElement>('[role="main"] h1')?.innerText?.trim() || '';
      const isInGroupPage = window.location.pathname.includes('/groups/');

      const articles = Array.from(
        document.querySelectorAll<HTMLElement>('[role="main"] [role="article"]')
      );
      const out: RawExtractedArticle[] = [];

      for (let i = 0; i < articles.length; i++) {
        const el = articles[i]!;
        // Bỏ qua bài bình luận lồng bên trong bài chính
        if (el.parentElement?.closest('[role="article"]')) continue;
        const rect = el.getBoundingClientRect();
        if (rect.height < 80 || rect.bottom < -120 || rect.top > vh + 240) continue;

        const fullRaw = (el.innerText || '').trim();
        if (!fullRaw) continue;

        // Nhận diện bài quảng cáo / Được tài trợ
        const headText = fullRaw.slice(0, 260).normalize('NFC');
        const sponsored =
          /(?:^|[^\p{L}])(?:Được tài trợ|Sponsored)(?!\p{L})/iu.test(headText) ||
          Boolean(el.querySelector('a[aria-label="Được tài trợ"], a[aria-label="Sponsored"]'));

        // Đọc tên người đăng và nhóm từ tiêu đề bài
        let author = '';
        let groupName = isInGroupPage ? pageTitle : '';
        const headingLinks = Array.from(
          el.querySelectorAll<HTMLAnchorElement>('h2 a, h3 a, h4 a, strong a')
        );
        for (const a of headingLinks) {
          const txt = (a.innerText || '').trim();
          const href = a.getAttribute('href') || '';
          if (!txt || txt.length > 90) continue;
          if (href.includes('/groups/') && !href.includes('/user/')) {
            if (!groupName) groupName = txt;
          } else if (!author) {
            author = txt;
          }
        }

        // Lấy nội dung chữ chính của bài (ưu tiên khối [data-ad-preview="message"] hoặc dir="auto")
        const msgNodes = Array.from(
          el.querySelectorAll<HTMLElement>('[data-ad-preview="message"], [data-ad-comet-preview="message"]')
        );
        let text = '';
        if (msgNodes.length > 0) {
          text = msgNodes
            .map((n) => (n.innerText || '').trim())
            .filter(Boolean)
            .join('\n');
        } else {
          const autoBlocks = Array.from(el.querySelectorAll<HTMLElement>('div[dir="auto"]'))
            .filter((n) => !n.closest('[aria-label*="Bình luận"], [aria-label*="Comment"], form'))
            .map((n) => (n.innerText || '').trim())
            .filter((t) => t.length >= 6 && t !== author && t !== groupName);
          const deduped: string[] = [];
          for (const t of autoBlocks) {
            if (!deduped.some((prev) => prev.includes(t))) deduped.push(t);
          }
          text = deduped.join('\n');
        }

        // Bỏ chữ nút "Xem thêm" ở cuối text
        text = text.replace(/\n?(Xem thêm|See more)\s*$/i, '').trim();

        // Tìm link trực tiếp của bài viết (permalink)
        let postUrl = '';
        const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('a[href]'));
        for (const a of links) {
          const href = a.href || a.getAttribute('href') || '';
          if (
            /\/(posts|permalink|videos|reel|watch)\/|story_fbid=|multi_permalinks=|\/photo\b/i.test(
              href
            )
          ) {
            postUrl = href;
            break;
          }
        }

        // Tìm vị trí nút "Xem thêm" nếu đang nằm trong khung nhìn
        let seeMorePoint: { x: number; y: number } | null = null;
        let hasSeeMore = false;
        for (const btn of Array.from(el.querySelectorAll<HTMLElement>('[role="button"]'))) {
          const t = (btn.innerText || '').trim();
          if (t !== 'Xem thêm' && t !== 'See more') continue;
          hasSeeMore = true;
          const r = btn.getBoundingClientRect();
          if (r.width > 10 && r.height > 10 && r.top > 70 && r.bottom < vh - 50) {
            seeMorePoint = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          }
          break;
        }

        // Tìm vị trí dòng thời gian (vd "2 giờ", "15 phút") để hover lấy link thật khi FB ẩn href
        let timeHoverPoint: { x: number; y: number } | null = null;
        if (!postUrl) {
          for (const a of links) {
            const label = (a.innerText || a.getAttribute('aria-label') || '').trim();
            if (
              /^(\d+\s*(giờ|phút|ngày|tuần|giây|h|m|d|w|s)|Vừa xong|Just now|Hôm qua|Yesterday)/i.test(
                label
              )
            ) {
              const r = a.getBoundingClientRect();
              if (r.width > 8 && r.height > 8 && r.top > 60 && r.bottom < vh - 40) {
                timeHoverPoint = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
                break;
              }
            }
          }
        }

        out.push({
          domIndex: i,
          author,
          groupName,
          text,
          postUrl,
          sponsored,
          hasSeeMore,
          seeMorePoint,
          timeHoverPoint,
        });
      }

      return out;
    })
    .catch(() => []);
}

/**
 * Quét các bài viết đang hiện trên trang Facebook, bung "Xem thêm" nếu bật,
 * so khớp từ khóa và lấy link sạch (hover dòng thời gian nếu FB đang ẩn permalink).
 */
export async function scanFacebookVisiblePosts(
  page: Page,
  options: KeywordScanOptions,
  sessionSeen: Set<string>,
  /** Mọi bài đã đi qua màn hình, kể cả bài không khớp, để đếm đã xem bao nhiêu bài */
  readPosts?: Set<string>
): Promise<ScannedFbPost[]> {
  if (!options.includeKeywords.length) return [];

  let items = await extractVisibleArticles(page);
  if (!items.length) return [];

  // Bung tối đa 2 nút "Xem thêm" đang nằm trong khung nhìn để không lỡ từ khóa bị che
  if (options.autoExpandSeeMore) {
    let expanded = 0;
    for (const item of items) {
      if (expanded >= 2) break;
      if (item.sponsored && options.ignoreSponsored) continue;
      if (!item.seeMorePoint) continue;
      await page.mouse
        .move(item.seeMorePoint.x, item.seeMorePoint.y, { steps: 6 })
        .catch(() => undefined);
      await page.mouse
        .click(item.seeMorePoint.x, item.seeMorePoint.y, { delay: 60 })
        .catch(() => undefined);
      expanded += 1;
      await new Promise((r) => setTimeout(r, 450));
    }
    if (expanded > 0) {
      items = await extractVisibleArticles(page);
    }
  }

  const hits: ScannedFbPost[] = [];

  for (const item of items) {
    readPosts?.add(`${item.author}|${item.text.slice(0, 80)}`);
    if (options.ignoreSponsored && item.sponsored) continue;
    if (!item.text || item.text.length < options.minTextLength) continue;

    const matched = matchPostKeywords(item.text, options.includeKeywords, options.excludeKeywords);
    if (!matched.length) continue;

    let postUrl = normalizeFbPostUrl(item.postUrl);

    // Nếu khớp từ khóa mà FB chưa gắn href lên dòng thời gian -> di chuột nhẹ qua để FB hiện link thật
    if (!postUrl && item.timeHoverPoint) {
      await page.mouse
        .move(item.timeHoverPoint.x, item.timeHoverPoint.y, { steps: 6 })
        .catch(() => undefined);
      await new Promise((r) => setTimeout(r, 550));
      const refreshed = await extractVisibleArticles(page);
      const again = refreshed.find(
        (x) => x.author === item.author && x.text.slice(0, 60) === item.text.slice(0, 60)
      );
      if (again?.postUrl) {
        postUrl = normalizeFbPostUrl(again.postUrl);
      }
    }

    const dedupeKey = buildPostDedupeKey(postUrl, item.author, item.text);
    const textKey = buildPostDedupeKey('', item.author, item.text);
    const seenBefore = sessionSeen.has(dedupeKey) || sessionSeen.has(textKey);
    sessionSeen.add(dedupeKey);
    sessionSeen.add(textKey);
    if (seenBefore) continue;

    hits.push({
      dedupeKey,
      otherKeys: [textKey],
      author: item.author || 'Không rõ tác giả',
      groupName: item.groupName,
      text: item.text,
      postUrl,
      matchedKeywords: matched,
    });
  }

  return hits;
}
