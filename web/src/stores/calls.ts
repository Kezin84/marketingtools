import { computed, ref, shallowRef, watch } from 'vue';
import { defineStore } from 'pinia';
import { useAuthStore } from '@/stores/auth';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import {
  CALL_PAGE,
  callApi,
  hangUpOnLeave,
  type CallPlatform,
  type CallTarget,
  type LiveCall,
} from '@/utils/calls/callApi';
import {
  openCamera,
  openMic,
  type CallPeer,
  type PeerHooks,
  type PeerView,
} from '@/utils/calls/callPeer';
import { canSendVideo } from '@/utils/calls/callVideo';
import { createPagePeer } from '@/utils/calls/pagePeer';
import { createStreamPeer } from '@/utils/calls/streamPeer';
import { createTelegramPeer } from '@/utils/calls/telegramPeer';
import { WorkerOutdatedError, WorkerUnreachableError } from '@/utils/facebookApi';
import { closeCallNotifications } from '@/utils/pwa';
import { playCallWait, playingRingtoneId, playRingtone, stopRingtone } from '@/utils/sound';

const RETRY_MS = 3_000;
const OUTDATED_RETRY_MS = 60_000;
/** Để người dùng kịp đọc vì sao cuộc gọi hết */
const KEEP_ENDED_MS = 2_500;
const KEEP_NOTE_MS = 6_000;
const SIGNAL_TRIES = 5;
const MAX_SIGNALS = 100;
const RING_CHECK_MS = 500;

const RINGTONES: Record<CallPlatform, string> = {
  telegram: 'telegram_call',
  zalo: 'zalo_call',
  whatsapp: 'messenger_call',
  page: 'messenger_call',
};

type MakePeer = (
  mic: MediaStreamTrack,
  camera: MediaStreamTrack | null,
  hooks: PeerHooks
) => CallPeer;
interface PeerKind {
  make: MakePeer;
  /** Hình phải tự nén trong trang, có trình duyệt không làm được */
  packsVideo?: boolean;
  /** Đang gọi thoại thì bật được camera giữa chừng */
  addsCamera?: boolean;
}
const PEERS: Partial<Record<CallPlatform, PeerKind>> = {
  telegram: { make: createTelegramPeer, addsCamera: true },
  zalo: { make: createStreamPeer, packsVideo: true },
  whatsapp: { make: createStreamPeer, packsVideo: true, addsCamera: true },
  page: { make: createPagePeer, addsCamera: true },
};

/** Cuộc gọi trang này đang cầm */
export interface CallSession {
  call: LiveCall;
  link: PeerView['link'];
  theirMuted: boolean;
  theirVideo: MediaStream | null;
  muted: boolean;
  camera: MediaStreamTrack | null;
  facing: 'user' | 'environment';
  /** Giờ của máy này, vì đồng hồ điện thoại có thể lệch */
  talkAt: number;
  seconds: number;
}

const pause = (ms: number): Promise<void> => new Promise((r) => window.setTimeout(r, ms));

export const useCallsStore = defineStore('calls', () => {
  const auth = useAuthStore();
  const inbox = useInboxStore();
  const toast = useToastStore();

  const platforms = ref<CallPlatform[]>([]);
  const calls = ref<LiveCall[]>([]);
  /** Thay nguyên cả khối mỗi lần đổi, vì bên trong có hình và micro của trình duyệt */
  const session = shallowRef<CallSession | null>(null);
  const small = ref(false);
  /** Cuộc gọi đến đã bấm tắt chuông */
  const silenced = ref<string[]>([]);
  const answering = ref('');

  const live = computed(() =>
    session.value && session.value.call.phase !== 'ended' ? session.value : null
  );
  const incoming = computed(() =>
    calls.value.filter(
      (c) => !c.out && c.phase === 'ringing' && !c.owner && c.id !== session.value?.call.id
    )
  );

  let peer: CallPeer | null = null;
  let mic: MediaStreamTrack | null = null;
  /** Tăng mỗi lần mở hay đóng cuộc gọi, để việc của cuộc cũ xong muộn thì bỏ */
  let turn = 0;
  let queue: unknown[] = [];
  let sending = false;
  /** Tin tới trước khi biết mã cuộc gọi vừa bấm */
  let ahead: Array<{ call: string; data: unknown }> = [];
  let closing = 0;
  let screenLock: WakeLockSentinel | null = null;

  const patch = (p: Partial<CallSession>): void => {
    if (session.value) session.value = { ...session.value, ...p };
  };

  function openSession(call: LiveCall): number {
    window.clearTimeout(closing);
    session.value = {
      call,
      link: 'connecting',
      theirMuted: false,
      theirVideo: null,
      muted: false,
      camera: null,
      facing: 'user',
      talkAt: 0,
      seconds: 0,
    };
    small.value = false;
    queue = [];
    return ++turn;
  }

  /** Tắt micro, camera, đường truyền. Khung gọi còn hiện thêm chút để đọc lý do. */
  function closeSession(end: Partial<LiveCall>): void {
    const s = session.value;
    turn++;
    peer?.close();
    peer = null;
    mic?.stop();
    mic = null;
    queue = [];
    void screenLock?.release().catch(() => undefined);
    screenLock = null;
    if (!s) return;
    s.camera?.stop();
    session.value = {
      ...s,
      call: { ...s.call, ...end, phase: 'ended' },
      camera: null,
      theirVideo: null,
      seconds: s.talkAt ? Math.round((Date.now() - s.talkAt) / 1000) : 0,
    };
    window.clearTimeout(closing);
    // Còn nút Gửi lời xin phép thì chờ người dùng bấm
    if (end.needsConsent) return;
    closing = window.setTimeout(dismiss, end.note ? KEEP_NOTE_MS : KEEP_ENDED_MS);
  }

  function dismiss(): void {
    if (live.value) return;
    window.clearTimeout(closing);
    session.value = null;
  }

  async function flush(id: string, run: number): Promise<void> {
    if (sending) return;
    sending = true;
    let failures = 0;
    while (run === turn && queue.length > 0) {
      const items = queue.slice(0, MAX_SIGNALS);
      try {
        await callApi.signal(id, items);
        if (run === turn) queue.splice(0, items.length);
        failures = 0;
      } catch (err) {
        if (!(err instanceof WorkerUnreachableError) || ++failures >= SIGNAL_TRIES) break;
        await pause(failures * 400);
      }
    }
    sending = false;
    // Cuộc gọi mới mở trong lúc đang chờ tin của cuộc cũ
    if (run !== turn && queue.length > 0 && live.value) void flush(live.value.call.id, turn);
  }

  function connect(call: LiveCall, run: number): void {
    const kind = PEERS[call.platform];
    if (!kind || !mic) return;
    peer = kind.make(mic, session.value?.camera || null, {
      send: (data) => {
        if (run !== turn) return;
        queue.push(data);
        void flush(call.id, run);
      },
      onView: (v) => {
        if (run !== turn) return;
        patch(v);
        if (v.link === 'failed') void hangUp('Không nối được tiếng với máy bên kia');
      },
      onCameraRefused: (note) => {
        if (run !== turn || !live.value?.camera) return;
        toast.info(note);
        void Promise.resolve(cameraWork).then(() => {
          if (run === turn) return setCamera(null);
        });
      },
    });
    const early = ahead.filter((s) => s.call === call.id);
    ahead = [];
    for (const s of early) peer.receive(s.data);
    void keepScreenOn();
  }

  /** Điện thoại tắt màn hình là trình duyệt dừng micro */
  async function keepScreenOn(): Promise<void> {
    try {
      screenLock = (await navigator.wakeLock?.request('screen')) || null;
      if (!live.value) void screenLock?.release();
    } catch {
      // Máy không cho giữ sáng màn hình thì thôi
    }
  }

  /** Xin micro trước, để người bên kia không nghe chuông rồi thấy mình im lặng */
  async function openDevices(
    run: number,
    platform: CallPlatform,
    video: boolean
  ): Promise<boolean> {
    if (video && PEERS[platform]?.packsVideo && !(await canSendVideo())) {
      throw new Error('Trình duyệt này không gửi được hình. Dùng Chrome hoặc gọi thoại nhé.');
    }
    const sound = await openMic();
    const picture = video
      ? await openCamera('user').catch((err: Error) => {
          sound.stop();
          throw err;
        })
      : null;
    if (run !== turn) {
      sound.stop();
      picture?.stop();
      return false;
    }
    mic = sound;
    patch({ camera: picture });
    return true;
  }

  async function start(to: CallTarget, video: boolean): Promise<void> {
    if (live.value) {
      toast.info('Bạn đang có cuộc gọi khác, tắt máy trước rồi gọi tiếp');
      return;
    }
    const run = openSession({
      ...to,
      id: '',
      video,
      out: true,
      phase: 'calling',
      at: Date.now(),
      owner: CALL_PAGE,
    });
    ahead = [];
    try {
      if (!(await openDevices(run, to.platform, video))) return;
      const call = await callApi.start(to, video);
      if (run !== turn) {
        void callApi.hangUp(call.id).catch(() => undefined);
        return;
      }
      patch({ call: { ...call, name: to.name || call.name, avatar: to.avatar || call.avatar } });
      if (call.phase === 'ended') {
        closeSession({ end: call.end, note: call.note, needsConsent: call.needsConsent });
        return;
      }
      connect(call, run);
      sync(calls.value, false);
    } catch (err) {
      if (run === turn) closeSession({ end: 'failed', note: (err as Error).message });
    }
  }

  async function accept(call: LiveCall, video: boolean): Promise<void> {
    if (answering.value) return;
    answering.value = call.id;
    if (live.value) await hangUp();
    const run = openSession({ ...call, video, phase: 'connecting', owner: CALL_PAGE });
    ahead = [];
    try {
      if (!(await openDevices(run, call.platform, video))) return;
      const taken = await callApi.accept(call.id);
      if (run !== turn) return;
      patch({ call: { ...taken, video } });
      connect(taken, run);
      answering.value = '';
      sync(calls.value, false);
    } catch (err) {
      if (run === turn) closeSession({ end: 'failed', note: (err as Error).message });
    } finally {
      answering.value = '';
    }
  }

  const asking = ref(false);
  async function askConsent(): Promise<void> {
    const call = session.value?.call;
    if (!call?.needsConsent || asking.value) return;
    asking.value = true;
    try {
      await callApi.ask(call);
      toast.success('Đã gửi lời xin phép. Khách bấm đồng ý thì có thông báo cho bạn.');
      dismiss();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      asking.value = false;
    }
  }

  function decline(call: LiveCall): void {
    calls.value = calls.value.filter((c) => c.id !== call.id);
    callApi.hangUp(call.id).catch((err: Error) => toast.error(err.message));
  }

  async function hangUp(failed = ''): Promise<void> {
    const id = live.value?.call.id;
    if (!live.value) return;
    closeSession(failed ? { end: 'failed', note: failed } : { end: 'hangup' });
    if (id) await callApi.hangUp(id, failed).catch(() => undefined);
  }

  function silence(id: string): void {
    silenced.value = [...silenced.value, id];
  }

  const hasCameraButton = computed(() => {
    const call = session.value?.call;
    if (!call) return false;
    // Nghe cuộc gọi video mà chưa bật camera thì vẫn bật sau được
    const isVideo = call.video || calls.value.some((c) => c.id === call.id && c.video);
    return isVideo || Boolean(PEERS[call.platform]?.addsCamera);
  });

  function toggleMute(): void {
    const s = live.value;
    if (!s) return;
    peer?.setMuted(!s.muted);
    if (mic) mic.enabled = s.muted;
    patch({ muted: !s.muted });
  }

  type Facing = 'user' | 'environment' | null;
  let cameraWork: Promise<void> | null = null;
  /** Đang mở hay tắt dở thì thôi, bấm liền tay không bị chồng lên nhau */
  const setCamera = (facing: Facing): Promise<void> =>
    (cameraWork ??= changeCamera(facing).finally(() => (cameraWork = null)));
  async function changeCamera(facing: Facing): Promise<void> {
    const s = live.value;
    if (!s) return;
    const run = turn;
    try {
      // Nhiều điện thoại không cho mở hai camera cùng lúc
      if (s.camera) {
        s.camera.stop();
        patch({ camera: null });
      }
      const camera = facing ? await openCamera(facing) : null;
      if (run !== turn) {
        camera?.stop();
        return;
      }
      patch({ camera, facing: facing || s.facing });
      await peer?.setCamera(camera);
    } catch (err) {
      if (run !== turn) return;
      await peer?.setCamera(null).catch(() => undefined);
      toast.error((err as Error).message);
    }
  }
  const toggleCamera = (): Promise<void> =>
    setCamera(live.value?.camera ? null : live.value?.facing || 'user');
  const flipCamera = (): Promise<void> =>
    setCamera(live.value?.facing === 'user' ? 'environment' : 'user');

  /** Trạng thái mới của cuộc gọi trang này đang cầm */
  function sync(list: LiveCall[], restarted: boolean): void {
    const s = live.value;
    if (!s?.call.id || answering.value) return;
    const now = list.find((c) => c.id === s.call.id);
    if (!now) {
      if (restarted)
        closeSession({ end: 'failed', note: 'Worker trên điện thoại vừa khởi động lại' });
      return;
    }
    // Danh sách cũ, lấy từ trước lúc bấm nghe
    if (!now.owner && now.phase === 'ringing') return;
    if (now.owner && now.owner !== CALL_PAGE) {
      closeSession({ end: 'elsewhere' });
      return;
    }
    if (now.phase === 'ended') {
      closeSession({ end: now.end, note: now.end === 'failed' ? now.note : undefined });
      return;
    }
    patch({
      call: { ...s.call, phase: now.phase, name: s.call.name || now.name },
      talkAt: s.talkAt || (now.phase === 'talking' ? Date.now() : 0),
    });
  }

  let listenRun = 0;
  let listening: AbortController | null = null;
  async function listen(): Promise<void> {
    const run = ++listenRun;
    let boot = '';
    let seq = 0;
    while (run === listenRun) {
      listening = new AbortController();
      try {
        const res = await callApi.events(seq, boot, listening);
        if (run !== listenRun) return;
        const restarted = boot !== '' && boot !== res.boot;
        ({ boot, seq } = res);
        platforms.value = res.platforms;
        calls.value = res.calls;
        silenced.value = silenced.value.filter((id) => res.calls.some((c) => c.id === id));
        for (const s of res.signals) {
          if (peer && s.call === live.value?.call.id) peer.receive(s.data);
          else if (live.value) ahead.push(s);
        }
        sync(res.calls, restarted);
      } catch (err) {
        if (run !== listenRun) return;
        const outdated = err instanceof WorkerOutdatedError;
        if (outdated) platforms.value = [];
        calls.value = [];
        await pause(outdated ? OUTDATED_RETRY_MS : RETRY_MS);
      }
    }
  }

  const ringing = computed(() => {
    if (live.value) return live.value.call.phase === 'ringing' ? 'wait' : '';
    const call = incoming.value.find((c) => !silenced.value.includes(c.id));
    return call && inbox.notifSettings.soundEnabled ? RINGTONES[call.platform] : '';
  });
  let ringTimer = 0;
  watch(ringing, (tone) => {
    window.clearInterval(ringTimer);
    stopRingtone();
    if (!tone) return;
    const ring = (): void => {
      if (playingRingtoneId.value) return;
      void (tone === 'wait' ? playCallWait() : playRingtone(tone));
    };
    ring();
    ringTimer = window.setInterval(ring, RING_CHECK_MS);
  });

  watch(
    () => incoming.value.length,
    (n) => {
      if (!n) void closeCallNotifications();
    }
  );

  function onLeave(): void {
    const id = live.value?.call.id;
    if (id) hangUpOnLeave(id, auth.idToken);
  }
  function askBeforeLeave(ev: BeforeUnloadEvent): void {
    if (live.value) ev.preventDefault();
  }
  function onShow(): void {
    if (!document.hidden && live.value) void keepScreenOn();
  }

  function begin(): void {
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('beforeunload', askBeforeLeave);
    document.addEventListener('visibilitychange', onShow);
    void listen();
  }
  function stop(): void {
    listenRun++;
    listening?.abort();
    void hangUp();
    calls.value = [];
    platforms.value = [];
    window.removeEventListener('pagehide', onLeave);
    window.removeEventListener('beforeunload', askBeforeLeave);
    document.removeEventListener('visibilitychange', onShow);
  }

  return {
    platforms,
    session,
    live,
    incoming,
    small,
    hasCameraButton,
    silenced,
    answering,
    begin,
    stop,
    start,
    accept,
    decline,
    asking,
    askConsent,
    hangUp,
    dismiss,
    silence,
    toggleMute,
    toggleCamera,
    flipCamera,
  };
});
