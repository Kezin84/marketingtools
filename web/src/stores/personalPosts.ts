import { defineStore } from 'pinia';
import { ref } from 'vue';
import { uploadMediaFiles } from '@/config/firebase';
import { useToastStore } from '@/stores/toast';
import { facebookApi, WorkerOutdatedError, type PersonalPost } from '@/utils/facebookApi';
import { emptyExtras, toUploaded, type DraftFile } from '@/utils/postExtras';
import { pickPostMedia } from '@/utils/postMedia';

const RUNNING_POLL_MS = 2_500;
const IDLE_POLL_MS = 30_000;

const emptyDraft = () => ({
  id: crypto.randomUUID() as string,
  /** Nick của lần gửi gần nhất, xem submit */
  accountId: '',
  mode: 'remind' as PersonalPost['mode'],
  text: '',
  files: [] as DraftFile[],
  extras: emptyExtras(),
  audience: 'FRIENDS' as PersonalPost['audience'],
  scheduleOn: false,
  scheduleAt: '',
});

/** Bài đăng lên tường nick cá nhân, worker giữ danh sách và giờ hẹn. */
export const usePersonalPostsStore = defineStore('personalPosts', () => {
  const toast = useToastStore();
  const posts = ref<PersonalPost[]>([]);
  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');
  const draft = ref(emptyDraft());
  /** Bài nhắc đang mở phần chép chữ, sang Facebook */
  const openId = ref('');
  /** Thẻ bạn bè trong ô soạn là bạn của nick nào */
  const tagsFor = ref('');
  const uploading = ref(false);
  const sending = ref(false);
  let timer = 0;
  let viewing = false;

  async function load(): Promise<void> {
    window.clearTimeout(timer);
    try {
      posts.value = await facebookApi.personalPosts();
      loadState.value = 'ready';
    } catch (err) {
      const outdated = err instanceof WorkerOutdatedError;
      if (outdated || loadState.value !== 'ready') {
        loadState.value = outdated ? 'outdated' : 'error';
        loadError.value = (err as Error).message;
      }
    }
    window.clearTimeout(timer);
    if (!viewing) return;
    const running = posts.value.some((p) => p.state === 'running' || p.state === 'scheduled' && p.at <= Date.now());
    timer = window.setTimeout(() => void load(), running ? RUNNING_POLL_MS : IDLE_POLL_MS);
  }

  function setViewing(on: boolean): void {
    viewing = on;
    window.clearTimeout(timer);
    if (on) void load();
  }

  async function addFiles(files: File[]): Promise<void> {
    if (uploading.value || files.length === 0) return;
    const ok = pickPostMedia(files, draft.value.files, toast.error);
    if (ok.length === 0) return;
    uploading.value = true;
    try {
      draft.value.files = [...draft.value.files, ...(await uploadMediaFiles(ok))];
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      uploading.value = false;
    }
  }

  async function submit(accountId: string): Promise<PersonalPost | null> {
    if (sending.value || uploading.value) return null;
    const d = draft.value;
    // Đổi sang nick khác là một bài khác
    if (d.accountId !== accountId) Object.assign(d, { accountId, id: crypto.randomUUID() });
    sending.value = true;
    try {
      // Mã bài giữ nguyên tới khi worker nhận, nên bấm lại sau khi mất mạng không tạo hai bài
      const post = await facebookApi.createPersonalPost({
        id: d.id,
        accountId: d.accountId,
        mode: d.mode,
        text: d.text.trim(),
        files: d.files.map(toUploaded),
        audience: d.audience,
        at: d.scheduleOn ? new Date(d.scheduleAt).getTime() : 0,
        extras: d.extras,
      });
      draft.value = { ...emptyDraft(), mode: d.mode, audience: d.audience };
      await load();
      return post;
    } catch (err) {
      toast.error((err as Error).message);
      return null;
    } finally {
      sending.value = false;
    }
  }

  async function act(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      toast.error((err as Error).message);
    }
    await load();
  }
  const remove = (id: string): Promise<void> => act(() => facebookApi.deletePersonalPost(id));
  const markDone = (id: string): Promise<void> => act(() => facebookApi.donePersonalPost(id));

  /** Đưa bài cũ về ô soạn để sửa và gửi lại thành bài mới */
  function reuse(p: PersonalPost): void {
    draft.value = {
      ...emptyDraft(),
      mode: p.mode,
      text: p.text,
      audience: p.audience,
      extras: p.extras || emptyExtras(),
      files: p.files.map((f) => ({
        id: f.filename,
        filename: f.filename,
        originalName: f.name,
        mimeType: f.mimeType,
        size: 0,
        kind: f.mimeType.startsWith('video/') ? 'video' : 'photo',
        spoiler: false,
      })),
    };
  }

  return {
    posts,
    loadState,
    loadError,
    draft,
    openId,
    tagsFor,
    uploading,
    sending,
    load,
    setViewing,
    addFiles,
    submit,
    remove,
    markDone,
    reuse,
  };
});
