import {
  channelOf,
  channelSection,
  codecsOf,
  dataSection,
  extensionsOf,
  readSdp,
  rejectedSection,
  ssrcsOf,
  writeSdp,
  type Channel,
  type Section,
  type Transport,
} from './sdp';
import { Speaker, type CallPeer, type PeerHooks, type PeerLink } from './callPeer';

/**
 * Nối tiếng và hình thẳng tới ứng dụng Telegram của khách. Hai bên trao đổi bốn loại tin:
 * InitialSetup (địa chỉ và khóa đường truyền), NegotiateChannels (kênh tiếng, hình và cách nén),
 * Candidates (các đường mạng thử được), MediaState (đang tắt micro, đang bật camera).
 * Mỗi bên tự mời kênh mình phát, bên kia trả lời bằng đúng mã của lời mời.
 */
interface StartInfo {
  out: boolean;
  relayOnly: boolean;
  servers: RTCIceServer[];
}
interface Offer {
  exchangeId: string;
  contents: Channel[];
}

/** Ứng dụng bên kia mời kênh của họ ngay sau khi trả lời. Mình mời thêm trước lúc đó thì họ mất tiếng. */
const HOLD_MS = 10_000;
const LOST_AFTER_MS = 2_000;
const GIVE_UP_MS = 25_000;
const RESTART_GAP_MS = 5_000;
const MAX_FAILS = 3;
const MAX_CHANNELS = 64;
const MAX_CANDIDATES = 200;
const AUDIO_BITRATE = 32_000;
const VIDEO_BITRATE = 1_200_000;
/** Ứng dụng Telegram đọc chắc nhất hai kiểu này. H.265 của trình duyệt thì nhiều máy không đọc được. */
const VIDEO_FIRST = navigator.userAgent.includes('Firefox')
  ? ['video/vp8', 'video/h264']
  : ['video/h264', 'video/vp8'];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isToken = (v: unknown): v is string =>
  typeof v === 'string' && /^[\x21-\x7e]{1,300}$/.test(v);
const isNumber = (v: unknown): boolean => /^\d{1,10}$/.test(String(v));

/** Tin từ máy lạ: sai một chỗ là bỏ, để không có gì lạ lọt vào mô tả đường truyền */
function readChannel(raw: unknown): Channel | null {
  if (!isRecord(raw) || (raw.type !== 'audio' && raw.type !== 'video') || !isNumber(raw.ssrc)) {
    return null;
  }
  const list = (v: unknown): Array<Record<string, unknown>> =>
    Array.isArray(v) ? v.slice(0, 64).filter(isRecord) : [];
  return {
    type: raw.type,
    ssrc: String(raw.ssrc),
    ssrcGroups: list(raw.ssrcGroups)
      .filter((g) => isToken(g.semantics) && Array.isArray(g.ssrcs) && g.ssrcs.every(isNumber))
      .map((g) => ({
        semantics: String(g.semantics),
        ssrcs: (g.ssrcs as unknown[]).map(String),
      })),
    payloadTypes: list(raw.payloadTypes)
      .filter((p) => isNumber(p.id) && isToken(p.name) && isNumber(p.clockrate))
      .map((p) => ({
        id: Number(p.id),
        name: String(p.name),
        clockrate: Number(p.clockrate),
        channels: Number(p.channels) || 0,
        parameters: Object.fromEntries(
          Object.entries(isRecord(p.parameters) ? p.parameters : {}).filter(
            ([k, v]) => (k === '' || isToken(k)) && isToken(v)
          )
        ) as Record<string, string>,
        feedbackTypes: list(p.feedbackTypes)
          .filter((f) => isToken(f.type))
          .map((f) => ({ type: String(f.type), subtype: String(f.subtype || '') })),
      })),
    rtpExtensions: list(raw.rtpExtensions)
      .filter((e) => isNumber(e.id) && isToken(e.uri))
      .map((e) => ({ id: Number(e.id), uri: String(e.uri) })),
  };
}

/** Kiểu nén mà trình duyệt này không giải được thì bỏ khỏi lời đáp, kẻo bên kia chọn đúng kiểu đó */
function playable(c: Channel): Channel {
  const known = RTCRtpReceiver.getCapabilities?.(c.type)?.codecs;
  if (!known) return c;
  const names = new Set(known.map((k) => k.mimeType.split('/')[1].toLowerCase()));
  const kept = new Set(
    c.payloadTypes.filter((p) => names.has(p.name.toLowerCase())).map((p) => p.id)
  );
  return {
    ...c,
    payloadTypes: c.payloadTypes.filter((p) => {
      const helps = p.parameters?.apt;
      return kept.has(p.id) && (!helps || kept.has(Number(helps)));
    }),
  };
}

export function createTelegramPeer(
  mic: MediaStreamTrack,
  camera: MediaStreamTrack | null,
  hooks: PeerHooks
): CallPeer {
  const speaker = new Speaker(hooks.onRemoteAudioTrack);
  const view = {
    link: 'connecting' as PeerLink,
    theirMuted: false,
    theirVideo: null as MediaStream | null,
  };
  let pc: RTCPeerConnection | null = null;
  let out = false;
  let closed = false;
  let muted = false;
  let video = camera;
  let audioSender: RTCRtpTransceiver | null = null;
  let videoSender: RTCRtpTransceiver | null = null;
  let data: RTCDataChannel | null = null;

  /** Mọi việc với đường truyền làm lần lượt, trình duyệt không cho chồng lên nhau */
  let line = Promise.resolve();
  let theirs: Transport | null = null;
  let sentSetup = '';
  let candidates: string[] = [];
  let unread: Offer[] = [];
  let beforeStart: unknown[] = [];

  const myOffers = new Set<string>();
  let pendingOffer = '';
  let wantOffer = false;
  let gotAnswer = false;
  let answeredOnce = false;
  let holdUntil = 0;
  let earlyOffer: Offer | null = null;
  let fails = 0;

  /** Kênh bên kia phát, theo tên kênh trong mô tả của trình duyệt này */
  let heard = new Map<string, Channel>();
  let heardNow = new Set<string>();
  /** Bên kia nhận kênh nào của mình, theo số nguồn phát */
  let accepted = new Map<string, Channel>();
  const droppedExtensions = new Map<number, string>();

  /** null = bên kia chưa báo, lúc đó thấy có hình chạy thì hiện */
  let theirCamera: boolean | null = null;
  const videoTracks: MediaStreamTrack[] = [];
  const timers = new Set<number>();
  let lostTimer = 0;
  let giveUpTimer = 0;
  let restartedAt = 0;

  const later = (ms: number, fn: () => void): number => {
    const id = window.setTimeout(() => {
      timers.delete(id);
      if (!closed) fn();
    }, ms);
    timers.add(id);
    return id;
  };
  const cancel = (id: number): void => {
    window.clearTimeout(id);
    timers.delete(id);
  };
  const send = (message: unknown): void => hooks.send({ type: 'peer', message });

  function show(): void {
    if (closed) return;
    // Có thể có hai hình: camera và chia sẻ màn hình. Hình nào đang chạy và mới hơn thì hiện.
    const live = videoTracks.filter((t) => t.readyState === 'live').reverse();
    const moving = live.find((t) => !t.muted);
    const track = theirCamera ? moving || live[0] : theirCamera === null ? moving : undefined;
    if (view.theirVideo?.getVideoTracks()[0] !== track) {
      view.theirVideo = track ? new MediaStream([track]) : null;
    }
    hooks.onView({ ...view });
  }

  function setLink(link: PeerLink): void {
    if (view.link === link || view.link === 'failed') return;
    view.link = link;
    show();
  }

  // ---- Lời mời và lời đáp ----

  function run(job: () => Promise<void>): void {
    line = line
      .then(async () => {
        if (closed || !pc) return;
        await job();
        tuneSenders();
        await makeOffer();
        flushCandidates();
      })
      .catch((err: Error) => {
        if (!closed) console.warn('[Call] Lỗi nối máy:', err.message);
      });
  }

  const isMine = (s: Section): boolean => s.kind !== 'application' && !heard.has(s.mid);
  const isSending = (s: Section): boolean =>
    s.direction === 'sendonly' || s.direction === 'sendrecv';

  function sendSetup(t: Transport | null): void {
    if (!t) return;
    const mark = `${t.ufrag} ${t.pwd} ${t.fingerprint}`;
    if (mark === sentSetup) return;
    sentSetup = mark;
    send({
      '@type': 'InitialSetup',
      ufrag: t.ufrag,
      pwd: t.pwd,
      renomination: false,
      // Vai trò giữ nguyên cả cuộc gọi: người gọi mở, người nghe chờ
      fingerprints: [
        { hash: t.hash, setup: out ? 'actpass' : 'passive', fingerprint: t.fingerprint },
      ],
    });
  }

  function newOfferId(): string {
    let id = '';
    while (!id || id === '0' || myOffers.has(id)) {
      id = String(crypto.getRandomValues(new Uint32Array(1))[0]);
    }
    myOffers.add(id);
    return id;
  }

  async function makeOffer(): Promise<void> {
    if (!pc || !wantOffer || pc.signalingState !== 'stable') return;
    // Người nghe chỉ được mời kênh của mình sau khi đã đáp lời mời đầu của người gọi
    if (!out && !answeredOnce) return;
    if (out && !answeredOnce && Date.now() < holdUntil) return;
    wantOffer = false;
    await pc.setLocalDescription();
    const { sections, transport } = readSdp(pc.localDescription!.sdp);
    pendingOffer = newOfferId();
    sendSetup(transport);
    send({
      '@type': 'NegotiateChannels',
      exchangeId: pendingOffer,
      contents: sections
        .filter((s) => isMine(s) && !s.rejected && isSending(s) && ssrcsOf(s).length)
        .map(channelOf),
    });
  }

  const remoteSdp = (sections: string[][]): string =>
    writeSdp(sections, theirs!, out ? 'passive' : 'active');

  /** Kênh mình phát, nhìn từ phía bên kia: họ nhận hoặc không nhận */
  function mirrorOf(s: Section, answer?: Channel): string[] {
    return answer
      ? channelSection(s.mid, answer, 'recvonly', false)
      : channelSection(s.mid, { ...channelOf(s), payloadTypes: codecsOf(s) }, 'inactive', false);
  }
  const heardSection = (mid: string, c: Channel, on: boolean): string[] =>
    channelSection(mid, c, on ? 'sendonly' : 'inactive', on);

  const usable = (c: Channel): Channel => ({
    ...c,
    rtpExtensions: c.rtpExtensions.filter(({ id, uri }) => {
      const dropped = droppedExtensions.get(id);
      return !dropped || dropped === uri;
    }),
  });

  async function takeAnswer({ contents }: Offer): Promise<void> {
    if (!pc || pc.signalingState !== 'have-local-offer') return;
    pendingOffer = '';
    const { sections } = readSdp(pc.localDescription!.sdp);
    const bySource = new Map(contents.map((c) => [c.ssrc, usable(c)]));
    const nextAccepted = new Map<string, Channel>();
    // Chỉ được kê những phần mở rộng mình đã mời
    const offered = (s: Section, c: Channel): Channel => {
      const uris = new Set(extensionsOf(s).map((e) => e.uri));
      return { ...c, rtpExtensions: c.rtpExtensions.filter((e) => uris.has(e.uri)) };
    };
    const built = sections.map((s) => {
      if (s.rejected) return rejectedSection(s);
      if (s.kind === 'application') return dataSection(s.mid);
      const their = heard.get(s.mid);
      if (their) return heardSection(s.mid, offered(s, their), heardNow.has(s.mid));
      const [source = ''] = ssrcsOf(s);
      const answer = isSending(s) ? bySource.get(source) : undefined;
      if (answer) nextAccepted.set(source, answer);
      return mirrorOf(s, answer && offered(s, answer));
    });
    try {
      await pc.setRemoteDescription({ type: 'answer', sdp: remoteSdp(built) });
      accepted = nextAccepted;
      fails = 0;
    } catch (err) {
      await pc.setLocalDescription({ type: 'rollback' });
      wantOffer = ++fails < MAX_FAILS;
      throw err;
    }
    if (gotAnswer) return;
    gotAnswer = true;
    if (earlyOffer) {
      const offer = earlyOffer;
      earlyOffer = null;
      await takeOffer(offer);
    } else if (out && !answeredOnce) {
      holdUntil = Date.now() + HOLD_MS;
      later(HOLD_MS + 50, () => run(async () => undefined));
    }
  }

  async function takeOffer(offer: Offer): Promise<void> {
    if (!pc) return;
    if (pendingOffer) {
      if (out) {
        // Hai bên mời cùng lúc: lời mời của người gọi được giữ
        if (!gotAnswer) earlyOffer = offer;
        return;
      }
      for (const s of readSdp(pc.localDescription!.sdp).sections) {
        for (const e of extensionsOf(s)) droppedExtensions.set(e.id, e.uri);
      }
      await pc.setLocalDescription({ type: 'rollback' });
      pendingOffer = '';
      wantOffer = true;
    }
    const nextHeard = new Map(heard);
    const nextNow = new Set<string>();
    for (const c of offer.contents) {
      const mid = `r${c.ssrc}`;
      const known = nextHeard.get(mid);
      if (known && known.type !== c.type) return;
      nextHeard.set(mid, playable(usable(c)));
      nextNow.add(mid);
    }
    if (nextHeard.size > MAX_CHANNELS) return;
    const current = pc.currentLocalDescription;
    const sections = current ? readSdp(current.sdp).sections : [];
    const built = sections.map((s) => {
      if (s.rejected) return rejectedSection(s);
      if (s.kind === 'application') return dataSection(s.mid);
      const their = nextHeard.get(s.mid);
      if (their) return heardSection(s.mid, their, nextNow.has(s.mid));
      return mirrorOf(s, isSending(s) ? accepted.get(ssrcsOf(s)[0] || '') : undefined);
    });
    const placed = new Set(sections.map((s) => s.mid));
    for (const [mid, c] of nextHeard) {
      if (!placed.has(mid)) built.push(heardSection(mid, c, nextNow.has(mid)));
    }
    if (!sections.some((s) => s.kind === 'application')) built.push(dataSection('d'));

    await pc.setRemoteDescription({ type: 'offer', sdp: remoteSdp(built) });
    heard = nextHeard;
    heardNow = nextNow;
    try {
      await pc.setLocalDescription();
    } catch (err) {
      await pc.setRemoteDescription({ type: 'rollback' } as RTCSessionDescriptionInit);
      throw err;
    }
    answeredOnce = true;
    const local = readSdp(pc.localDescription!.sdp);
    sendSetup(local.transport);
    send({
      '@type': 'NegotiateChannels',
      exchangeId: offer.exchangeId,
      contents: local.sections
        .filter((s) => heardNow.has(s.mid) && !s.rejected && s.direction === 'recvonly')
        .map((s) => {
          const { ssrc, ssrcGroups } = heard.get(s.mid)!;
          return { ...channelOf(s), ssrc, ssrcGroups };
        }),
    });
  }

  function takeChannels(offer: Offer): void {
    if (!theirs) {
      if (unread.length < 16) unread.push(offer);
      return;
    }
    run(async () => {
      if (offer.exchangeId === pendingOffer) await takeAnswer(offer);
      // Lời đáp cho lời mời đã bỏ thì thôi
      else if (!myOffers.has(offer.exchangeId)) await takeOffer(offer);
    });
  }

  // ---- Đường mạng ----

  function flushCandidates(): void {
    if (!pc?.remoteDescription || pc.signalingState !== 'stable') return;
    const { sdp } = pc.remoteDescription;
    const waiting = candidates;
    candidates = [];
    for (const candidate of waiting) {
      const ufrag = / ufrag (\S+)/.exec(candidate)?.[1];
      if (ufrag && !sdp.includes(`a=ice-ufrag:${ufrag}\r\n`)) candidates.push(candidate);
      else void pc.addIceCandidate({ candidate, sdpMLineIndex: 0 }).catch(() => undefined);
    }
  }

  function restart(): void {
    if (!pc || !out || Date.now() - restartedAt < RESTART_GAP_MS) return;
    restartedAt = Date.now();
    pc.restartIce();
    wantOffer = true;
    run(async () => undefined);
  }

  function watchLink(): void {
    if (!pc) return;
    const state = pc.iceConnectionState;
    if (state === 'connected' || state === 'completed') {
      cancel(lostTimer);
      cancel(giveUpTimer);
      lostTimer = giveUpTimer = 0;
      if (view.link !== 'connected') hooks.send({ type: 'connected' });
      setLink('connected');
      return;
    }
    if (state !== 'disconnected' && state !== 'failed') return;
    giveUpTimer ||= later(GIVE_UP_MS, () => setLink('failed'));
    lostTimer ||= later(state === 'failed' ? 0 : LOST_AFTER_MS, () => {
      if (view.link === 'connected') setLink('lost');
      restart();
      // Mạng vẫn chưa lại thì thử tiếp cho tới khi bỏ cuộc
      const again = window.setInterval(() => {
        if (closed || !lostTimer) window.clearInterval(again);
        else restart();
      }, RESTART_GAP_MS);
    });
  }

  // ---- Tiếng và hình ----

  function tuneSenders(): void {
    mic.enabled = !muted;
    const tune = (t: RTCRtpTransceiver | null, active: boolean, maxBitrate: number): void => {
      const p = t?.sender.getParameters();
      if (!t || !p?.encodings?.length) return;
      const [e] = p.encodings;
      if (e.active === active && e.maxBitrate === maxBitrate) return;
      Object.assign(e, { active, maxBitrate });
      void t.sender.setParameters(p).catch(() => undefined);
    };
    tune(audioSender, !muted, AUDIO_BITRATE);
    tune(videoSender, Boolean(video), VIDEO_BITRATE);
  }

  function sendState(): void {
    if (data?.readyState !== 'open') return;
    data.send(
      JSON.stringify({
        '@type': 'MediaState',
        muted,
        lowBattery: false,
        videoState: video ? 'active' : 'inactive',
        screencastState: 'inactive',
        videoRotation: 0,
      })
    );
  }

  function useData(channel: RTCDataChannel): void {
    data = channel;
    channel.onopen = sendState;
    channel.onmessage = ({ data: text }) => {
      try {
        onPeer(JSON.parse(String(text)));
      } catch {
        // Không phải tin của cuộc gọi
      }
    };
  }

  function preferCodecs(t: RTCRtpTransceiver): void {
    const all = RTCRtpReceiver.getCapabilities?.('video')?.codecs;
    if (!all || !t.setCodecPreferences) return;
    const rank = (c: { mimeType: string }): number => {
      const at = VIDEO_FIRST.indexOf(c.mimeType.toLowerCase());
      return at < 0 ? VIDEO_FIRST.length : at;
    };
    const kept = all.filter((c) => c.mimeType.toLowerCase() !== 'video/h265');
    try {
      t.setCodecPreferences([...kept].sort((a, b) => rank(a) - rank(b)));
    } catch {
      // Trình duyệt không cho chọn thì dùng thứ tự sẵn có
    }
  }

  async function setCamera(track: MediaStreamTrack | null): Promise<void> {
    const was = Boolean(video);
    video = track;
    if (!pc) return;
    if (videoSender) {
      await videoSender.sender.replaceTrack(track);
      videoSender.direction = track ? 'sendonly' : 'inactive';
    } else if (track) {
      videoSender = pc.addTransceiver(track, { direction: 'sendonly' });
      preferCodecs(videoSender);
    }
    tuneSenders();
    sendState();
    if (was === Boolean(track)) return;
    wantOffer = true;
    run(async () => undefined);
  }

  function begin(info: StartInfo): void {
    if (pc || closed) return;
    out = info.out;
    pc = new RTCPeerConnection({
      iceServers: info.servers,
      iceTransportPolicy: info.relayOnly ? 'relay' : 'all',
      bundlePolicy: 'max-bundle',
    });
    if (out) useData(pc.createDataChannel('data'));
    pc.ondatachannel = ({ channel }) => useData(channel);
    pc.oniceconnectionstatechange = watchLink;
    pc.onicecandidate = ({ candidate }) => {
      if (!candidate?.candidate || candidate.component === 'rtcp') return;
      const { candidate: text, usernameFragment } = candidate;
      const sdpString =
        usernameFragment && !text.includes(' ufrag ') ? `${text} ufrag ${usernameFragment}` : text;
      send({ '@type': 'Candidates', candidates: [{ sdpString }] });
    };
    pc.ontrack = ({ track }) => {
      if (track.kind === 'audio') speaker.play(track);
      else if (!videoTracks.includes(track)) {
        videoTracks.push(track);
        track.onmute = track.onunmute = track.onended = show;
      }
      show();
    };
    audioSender = pc.addTransceiver(mic, { direction: 'sendonly' });
    if (video) {
      videoSender = pc.addTransceiver(video, { direction: 'sendonly' });
      preferCodecs(videoSender);
    }
    giveUpTimer = later(GIVE_UP_MS, () => setLink('failed'));
    wantOffer = true;
    run(async () => undefined);
    for (const message of beforeStart.splice(0)) onPeer(message);
  }

  function onPeer(raw: unknown): void {
    if (!isRecord(raw)) return;
    if (!pc) {
      if (beforeStart.length < 64) beforeStart.push(raw);
      return;
    }
    switch (raw['@type']) {
      case 'InitialSetup': {
        const [print] = Array.isArray(raw.fingerprints) ? raw.fingerprints.filter(isRecord) : [];
        if (![raw.ufrag, raw.pwd, print?.hash, print?.fingerprint].every(isToken)) return;
        theirs = {
          ufrag: String(raw.ufrag),
          pwd: String(raw.pwd),
          hash: String(print.hash),
          fingerprint: String(print.fingerprint),
        };
        for (const offer of unread.splice(0)) takeChannels(offer);
        break;
      }
      case 'NegotiateChannels':
        if (!isNumber(raw.exchangeId) || !Array.isArray(raw.contents)) return;
        takeChannels({
          exchangeId: String(raw.exchangeId),
          contents: raw.contents
            .slice(0, 16)
            .map(readChannel)
            .filter((c) => c !== null),
        });
        break;
      case 'Candidates':
        for (const c of Array.isArray(raw.candidates) ? raw.candidates.filter(isRecord) : []) {
          if (typeof c.sdpString === 'string' && candidates.length < MAX_CANDIDATES) {
            candidates.push(c.sdpString.replace(/^a=/, ''));
          }
        }
        run(async () => undefined);
        break;
      case 'MediaState':
        view.theirMuted = raw.muted === true;
        theirCamera = raw.videoState === 'active' || raw.screencastState === 'active';
        show();
        break;
    }
  }

  return {
    receive: (raw) => {
      if (closed || !isRecord(raw)) return;
      if (raw.type === 'start') begin(raw as unknown as StartInfo);
      else if (raw.type === 'peer') onPeer(raw.message);
    },
    setMuted: (value) => {
      muted = value;
      tuneSenders();
      sendState();
    },
    setCamera,
    close: () => {
      closed = true;
      for (const id of timers) window.clearTimeout(id);
      speaker.close();
      pc?.close();
      pc = null;
      beforeStart = [];
      unread = [];
    },
  };
}
