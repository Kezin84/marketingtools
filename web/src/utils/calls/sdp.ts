/**
 * Trình duyệt mô tả đường truyền bằng văn bản SDP, còn ứng dụng Telegram trao đổi bằng JSON riêng.
 * Phần này đọc SDP thành từng kênh và dựng SDP từ kênh của bên kia.
 */
export interface Feedback {
  type: string;
  subtype: string;
}
export interface Codec {
  id: number;
  name: string;
  clockrate: number;
  channels: number;
  parameters?: Record<string, string>;
  feedbackTypes?: Feedback[];
}
/** Một chiều tiếng hoặc hình, đúng dạng Telegram gửi */
export interface Channel {
  type: 'audio' | 'video';
  ssrc: string;
  ssrcGroups?: Array<{ semantics: string; ssrcs: string[] }>;
  payloadTypes: Codec[];
  rtpExtensions: Array<{ id: number; uri: string }>;
}

export type Direction = 'sendrecv' | 'sendonly' | 'recvonly' | 'inactive';
export interface Section {
  kind: string;
  mid: string;
  /** Kênh đã bỏ hẳn, nhưng vẫn phải giữ chỗ */
  rejected: boolean;
  direction: Direction;
  formats: string[];
  lines: string[];
}
export interface Transport {
  ufrag: string;
  pwd: string;
  hash: string;
  fingerprint: string;
}

const DIRECTIONS: Direction[] = ['sendrecv', 'sendonly', 'recvonly', 'inactive'];
/** Tên kênh là chuyện riêng của mỗi máy, không đem đi thỏa thuận */
const LOCAL_ONLY = /^urn:ietf:params:rtp-hdrext:sdes:(mid|rtp-stream-id|repaired-rtp-stream-id)$/;

const attributes = (lines: string[], name: string): string[] => {
  const head = `a=${name}:`;
  return lines.filter((l) => l.startsWith(head)).map((l) => l.slice(head.length));
};

export function readSdp(sdp: string): { sections: Section[]; transport: Transport | null } {
  const [session, ...media] = sdp.split(/\r?\nm=/);
  const common = session.split(/\r?\n/);
  const sections = media.map((text): Section => {
    const lines = text.split(/\r?\n/).filter(Boolean);
    const [kind, port, , ...formats] = lines[0].split(' ');
    return {
      kind,
      formats,
      lines,
      mid: attributes(lines, 'mid')[0] || '',
      rejected: port === '0' && !lines.includes('a=bundle-only'),
      direction: DIRECTIONS.find((d) => lines.includes(`a=${d}`)) || 'sendrecv',
    };
  });
  const from = sections.find((s) => !s.rejected && attributes(s.lines, 'ice-ufrag').length);
  const find = (name: string): string =>
    attributes(from?.lines || [], name)[0] || attributes(common, name)[0] || '';
  const [hash = '', fingerprint = ''] = find('fingerprint').split(' ');
  const transport = { ufrag: find('ice-ufrag'), pwd: find('ice-pwd'), hash, fingerprint };
  return { sections, transport: transport.ufrag && fingerprint ? transport : null };
}

export const extensionsOf = (s: Section): Array<{ id: number; uri: string }> =>
  attributes(s.lines, 'extmap').flatMap((line) => {
    const [id, uri] = line.split(' ');
    const [number, way] = id.split('/');
    // Firefox ghi thêm chiều dùng, khác chiều của kênh thì không tính
    const usable = !way || way === 'sendrecv' || way === s.direction;
    return usable && !LOCAL_ONLY.test(uri) ? [{ id: Number(number), uri }] : [];
  });

export const ssrcsOf = (s: Section): string[] => [
  ...new Set(attributes(s.lines, 'ssrc').map((l) => l.split(' ')[0])),
];

function parametersOf(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of text.split(';').map((p) => p.trim())) {
    if (!part) continue;
    const at = part.indexOf('=');
    if (at < 0) out[''] = part;
    else out[part.slice(0, at)] = part.slice(at + 1);
  }
  return out;
}

export function codecsOf(s: Section): Codec[] {
  const about = (name: string, id: string): string[] =>
    attributes(s.lines, name)
      .filter((l) => l.startsWith(`${id} `))
      .map((l) => l.slice(id.length + 1));
  return s.formats.flatMap((id) => {
    const map = about('rtpmap', id)[0];
    if (!map) return [];
    const [name, clock, channels] = map.split('/');
    return [
      {
        id: Number(id),
        name,
        clockrate: Number(clock),
        channels: Number(channels) || 0,
        parameters: parametersOf(about('fmtp', id)[0] || ''),
        feedbackTypes: about('rtcp-fb', id).map((l) => {
          const [type, ...rest] = l.split(' ');
          return { type, subtype: rest.join(' ') };
        }),
      },
    ];
  });
}

/** Kênh mình gửi đi, đọc từ mô tả của trình duyệt */
export function channelOf(s: Section): Channel {
  const [main = ''] = ssrcsOf(s);
  const groups = attributes(s.lines, 'ssrc-group').map((l) => {
    const [semantics, ...ssrcs] = l.split(' ');
    return { semantics, ssrcs };
  });
  return {
    type: s.kind as Channel['type'],
    ssrc: main,
    ...(groups.length ? { ssrcGroups: groups } : {}),
    payloadTypes: codecsOf(s),
    rtpExtensions: extensionsOf(s),
  };
}

export const rejectedSection = (s: Section): string[] => [
  `m=${s.kind} 0 ${s.kind === 'application' ? 'UDP/DTLS/SCTP' : 'UDP/TLS/RTP/SAVPF'} ${s.formats.join(' ') || '0'}`,
  'c=IN IP4 0.0.0.0',
  `a=mid:${s.mid}`,
  'a=inactive',
];

export const dataSection = (mid: string): string[] => [
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  `a=mid:${mid}`,
  'a=sctp-port:5000',
  'a=max-message-size:262144',
];

/** speaking = bên kia phát trên kênh này nên phải kê số nguồn phát */
export function channelSection(
  mid: string,
  c: Channel,
  direction: Direction,
  speaking: boolean
): string[] {
  const groups = speaking ? c.ssrcGroups || [] : [];
  const sources = speaking ? [...new Set([c.ssrc, ...groups.flatMap((g) => g.ssrcs)])] : [];
  return [
    `m=${c.type} 9 UDP/TLS/RTP/SAVPF ${c.payloadTypes.map((p) => p.id).join(' ') || '0'}`,
    'c=IN IP4 0.0.0.0',
    `a=mid:${mid}`,
    ...c.rtpExtensions
      .filter((e) => !LOCAL_ONLY.test(e.uri))
      .map((e) => `a=extmap:${e.id} ${e.uri}`),
    `a=${direction}`,
    'a=rtcp-mux',
    ...c.payloadTypes.flatMap((p) => {
      const channels = c.type === 'audio' && p.channels ? `/${p.channels}` : '';
      const parameters = Object.entries(p.parameters || {}).map(([k, v]) => (k ? `${k}=${v}` : v));
      return [
        `a=rtpmap:${p.id} ${p.name}/${p.clockrate}${channels}`,
        ...(p.feedbackTypes || []).map((f) =>
          `a=rtcp-fb:${p.id} ${f.type} ${f.subtype || ''}`.trimEnd()
        ),
        ...(parameters.length ? [`a=fmtp:${p.id} ${parameters.join(';')}`] : []),
      ];
    }),
    ...groups.map((g) => `a=ssrc-group:${g.semantics} ${g.ssrcs.join(' ')}`),
    ...(sources.length ? [`a=msid:${mid} ${mid}`] : []),
    ...sources.map((s) => `a=ssrc:${s} cname:${mid}`),
  ];
}

export function writeSdp(sections: string[][], t: Transport, setup: 'active' | 'passive'): string {
  const isOn = (s: string[]): boolean => s[0].split(' ')[1] !== '0';
  const midOf = (s: string[]): string => attributes(s, 'mid')[0];
  const lines = [
    'v=0',
    'o=- 0 2 IN IP4 0.0.0.0',
    's=-',
    't=0 0',
    `a=group:BUNDLE ${sections.filter(isOn).map(midOf).join(' ')}`,
    'a=ice-options:trickle',
    ...sections.flatMap((s) =>
      isOn(s)
        ? [
            ...s,
            `a=ice-ufrag:${t.ufrag}`,
            `a=ice-pwd:${t.pwd}`,
            `a=fingerprint:${t.hash} ${t.fingerprint}`,
            `a=setup:${setup}`,
          ]
        : s
    ),
  ];
  // Dữ liệu do máy bên kia gửi: có dấu xuống dòng là chèn thêm được lệnh, nên từ chối cả bản
  if (lines.some((l) => /[\r\n]/.test(l))) throw new Error('Mô tả đường truyền không hợp lệ');
  return `${lines.join('\r\n')}\r\n`;
}
