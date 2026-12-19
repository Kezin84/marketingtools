const APPLE_EMOJI_CDN =
  'https://cdn.jsdelivr.net/npm/emoji-datasource-apple@15.1.2/img/apple/64';

// Matches standard emoji sequences (including skin tones, variation selectors & ZWJ sequences)
// without touching plain digits (0-9), #, *, or regular text characters.
const EMOJI_REGEX =
  /\p{Extended_Pictographic}(?:\uFE0F|\u{1F3FB}|\u{1F3FC}|\u{1F3FD}|\u{1F3FE}|\u{1F3FF})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\u{1F3FB}|\u{1F3FC}|\u{1F3FD}|\u{1F3FE}|\u{1F3FF})?)*/gu;

// Emojis whose canonical filename in emoji-datasource-apple requires -fe0f even if omitted in input
const FORCE_FE0F_BASE = new Set([
  '2764', // ❤️
  '26a0', // ⚠️
  '270c', // ✌️
  '2600', // ☀️
  '2601', // ☁️
  '2744', // ❄️
  '2708', // ✈️
  '270f', // ✏️
  '2714', // ✔️
  '2716', // ✖️
  '2733', // ✳️
  '2734', // ✴️
  '2747', // ❇️
  '2757', // ❗ (no fe0f, keep safe via fallback)
  '2b06', // ⬆️
  '2b07', // ⬇️
  '27a1', // ➡️
  '2b05', // ⬅️
  '1f6cd', // 🛍️
  '1f525', // 🔥 (does not use fe0f - kept out)
]);
FORCE_FE0F_BASE.delete('1f525');
FORCE_FE0F_BASE.delete('2757');

export function emojiToCodePoints(emoji: string): string[] {
  const pts: string[] = [];
  for (const ch of Array.from(emoji)) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined) {
      pts.push(cp.toString(16).toLowerCase());
    }
  }
  return pts;
}

/**
 * Returns [primaryUrl, alternateUrl] on jsDelivr Apple Emoji CDN.
 * Handles Telegram emojis that sometimes omit or include U+FE0F variation selector.
 */
export function getAppleEmojiUrls(emoji: string): [string, string | null] {
  const rawPts = emojiToCodePoints(emoji);
  if (rawPts.length === 0) return ['', null];

  const rawCode = rawPts.join('-');
  const strippedPts = rawPts.filter((p) => p !== 'fe0f');
  const strippedCode = strippedPts.join('-');

  // If single-base emoji known to require -fe0f (like ❤ -> 2764-fe0f)
  if (rawPts.length === 1 && FORCE_FE0F_BASE.has(rawCode)) {
    return [`${APPLE_EMOJI_CDN}/${rawCode}-fe0f.png`, `${APPLE_EMOJI_CDN}/${rawCode}.png`];
  }

  // If raw contains fe0f, try raw first then stripped as alternate
  if (rawCode !== strippedCode) {
    return [`${APPLE_EMOJI_CDN}/${rawCode}.png`, `${APPLE_EMOJI_CDN}/${strippedCode}.png`];
  }

  // Otherwise try raw first, then with -fe0f appended as alternate
  const withFe0f = rawPts.length === 1 ? `${rawCode}-fe0f` : null;
  return [
    `${APPLE_EMOJI_CDN}/${rawCode}.png`,
    withFe0f ? `${APPLE_EMOJI_CDN}/${withFe0f}.png` : null,
  ];
}

/**
 * Replaces raw Unicode emojis inside already-HTML-escaped text with crisp Apple iPhone emoji <img> tags.
 * Copies back as original Unicode emoji thanks to `alt`, and falls back gracefully if offline.
 */
export function replaceEmojisWithAppleImg(escapedText: string): string {
  if (!escapedText) return '';
  return escapedText.replace(EMOJI_REGEX, (match) => {
    const [primary, altUrl] = getAppleEmojiUrls(match);
    if (!primary) return match;
    const altAttr = match.replace(/"/g, '&quot;');
    const fallbackAttr = altUrl ? ` data-fb="${altUrl}"` : '';
    const onError =
      "if(this.dataset.fb&&!this.dataset.tried){this.dataset.tried='1';this.src=this.dataset.fb;}else{this.replaceWith(document.createTextNode(this.alt));}";
    return `<img src="${primary}" alt="${altAttr}" class="apple-emoji" loading="lazy" decoding="async" draggable="false"${fallbackAttr} onerror="${onError}" />`;
  });
}
