import { FacebookError, graph } from './graphClient';
import {
  assertGraphId,
  guarded,
  readUpload,
  requirePage,
  type UploadedFile,
} from './facebookService';
import { getFacebookState, type FacebookPage } from './facebookStore';

const MAX_PHOTOS = 10;
const MAX_PHOTO_MB = 10;
const MAX_VIDEO_MB = 50;
const MAX_MESSAGE = 20_000;
const MIN_AHEAD_MS = 10 * 60_000;
const MAX_AHEAD_MS = 30 * 24 * 60 * 60_000;
const VIDEO_TIMEOUT_MS = 15 * 60_000;
const JOB_TTL_MS = 60 * 60_000;

export interface FacebookPost {
  id: string;
  pageId: string;
  pageName: string;
  message: string;
  createdAt: number;
  /** 0 = đã đăng */
  scheduledAt: number;
  permalink: string;
  picture: string;
  comments: number;
  reactions: number;
  shares: number;
}

interface RawPost {
  id: string;
  message?: string;
  story?: string;
  created_time?: string;
  scheduled_publish_time?: number | string;
  permalink_url?: string;
  full_picture?: string;
  shares?: { count?: number };
  comments?: { summary?: { total_count?: number } };
  reactions?: { summary?: { total_count?: number } };
}

const https = (url?: string): string => (/^https:\/\//i.test(url || '') ? String(url) : '');

export const feedOptions = (page: FacebookPage) => ({
  token: page.token,
  appSecret: getFacebookState().appSecret,
  usageFor: `feed:${page.id}`,
});

export function toPost(p: RawPost, page: FacebookPage): FacebookPost {
  const at = p.scheduled_publish_time;
  return {
    id: p.id,
    pageId: page.id,
    pageName: page.name,
    message: p.message || p.story || '',
    createdAt: Date.parse(p.created_time || '') || 0,
    scheduledAt: at ? (/^\d+$/.test(String(at)) ? Number(at) * 1000 : Date.parse(String(at)) || 0) : 0,
    permalink: https(p.permalink_url),
    picture: https(p.full_picture),
    comments: p.comments?.summary?.total_count || 0,
    reactions: p.reactions?.summary?.total_count || 0,
    shares: p.shares?.count || 0,
  };
}

export async function listPosts(
  pageId: string,
  kind: string,
  after = ''
): Promise<{ items: FacebookPost[]; after: string }> {
  const page = requirePage(pageId);
  if (after) assertGraphId(after, 'Trang tiếp theo');
  const scheduled = kind === 'scheduled';
  const base = 'id,message,story,created_time,permalink_url,full_picture';
  const res = await guarded(() =>
    graph<{ data: RawPost[]; paging?: { next?: string; cursors?: { after?: string } } }>(
      `${pageId}/${scheduled ? 'scheduled_posts' : 'published_posts'}`,
      {
        ...feedOptions(page),
        params: {
          fields: scheduled
            ? `${base},scheduled_publish_time`
            : `${base},shares,comments.limit(0).summary(true),reactions.limit(0).summary(true)`,
          limit: scheduled ? '50' : '15',
          ...(after ? { after } : {}),
        },
      }
    )
  );
  return {
    items: res.data.map((p) => {
      const post = toPost(p, page);
      return scheduled ? post : { ...post, scheduledAt: 0 };
    }),
    after: res.paging?.next ? res.paging.cursors?.after || '' : '',
  };
}

export interface NewPost {
  pageId: string;
  message: string;
  files: UploadedFile[];
  /** 0 = đăng ngay */
  scheduleAt: number;
  firstComment: string;
}

export interface PostJob {
  state: 'running' | 'done' | 'failed';
  step: string;
  postId: string;
  error: string;
  /** Mất liên lạc giữa chừng: có thể bài đã lên rồi */
  unsure: boolean;
  warning: string;
}
let queue: Promise<void> = Promise.resolve();
const jobs = new Map<string, { at: number; job: PostJob }>();

function assertScheduleTime(at: number): void {
  const ahead = at - Date.now();
  if (ahead < MIN_AHEAD_MS) throw new Error('Giờ hẹn phải cách hiện tại ít nhất 10 phút');
  if (ahead > MAX_AHEAD_MS) throw new Error('Facebook chỉ cho hẹn trước tối đa 30 ngày');
}

function assertMessage(message: string): void {
  if (message.length > MAX_MESSAGE) throw new Error('Nội dung quá dài');
}

/**
 * Đăng chạy nền rồi web hỏi kết quả, vì tải video lên có thể lâu hơn thời gian một lần gọi.
 * Gọi lại cùng mã thì trả về bài đang đăng, không đăng thêm lần nữa.
 */
export function startPost(jobId: string, input: NewPost): PostJob {
  if (!/^[\w-]{8,64}$/.test(jobId)) throw new Error('Mã đăng bài không hợp lệ');
  for (const [id, x] of jobs) {
    if (x.job.state !== 'running' && Date.now() - x.at > JOB_TTL_MS) jobs.delete(id);
  }
  const existing = jobs.get(jobId);
  if (existing) return existing.job;

  const page = requirePage(input.pageId);
  const message = input.message.trim();
  assertMessage(message);
  if (!message && input.files.length === 0) throw new Error('Bài chưa có nội dung');
  if (input.scheduleAt) assertScheduleTime(input.scheduleAt);
  const videos = input.files.filter((f) => f.mimeType.startsWith('video/'));
  const photos = input.files.filter((f) => f.mimeType.startsWith('image/'));
  if (videos.length + photos.length < input.files.length) {
    throw new Error('Bài đăng chỉ kèm được ảnh hoặc video');
  }
  if (videos.length > 1 || (videos.length && photos.length)) {
    throw new Error('Mỗi bài chỉ kèm một video, hoặc nhiều ảnh');
  }
  if (photos.length > MAX_PHOTOS) throw new Error(`Mỗi bài tối đa ${MAX_PHOTOS} ảnh`);

  const job: PostJob = {
    state: 'running',
    step: 'Chờ tới lượt',
    postId: '',
    error: '',
    unsure: false,
    warning: '',
  };
  jobs.set(jobId, { at: Date.now(), job });
  // Lần lượt từng bài, để điện thoại không phải giữ nhiều video trong bộ nhớ cùng lúc
  queue = queue
    .then(() => publish(page, { ...input, message }, photos, videos[0], job))
    .catch((err) => {
      job.state = 'failed';
      job.error = (err as Error).message;
    })
    .finally(() => {
      const kept = jobs.get(jobId);
      if (kept) kept.at = Date.now();
    });
  return job;
}

export function getPostJob(jobId: string): PostJob {
  const found = jobs.get(jobId);
  if (!found) {
    // Worker vừa khởi động lại thì không còn nhớ
    return {
      state: 'failed',
      step: '',
      postId: '',
      error: 'Worker vừa khởi động lại nên không rõ kết quả',
      unsure: true,
      warning: '',
    };
  }
  return found.job;
}

const firstUrl = (text: string): string =>
  (text.match(/https?:\/\/[^\s<>"]+/i)?.[0] || '').replace(/[.,;:!?)\]}'"]+$/, '');

async function publish(
  page: FacebookPage,
  input: NewPost,
  photos: UploadedFile[],
  video: UploadedFile | undefined,
  job: PostJob
): Promise<void> {
  const schedule = input.scheduleAt
    ? {
        published: false,
        scheduled_publish_time: Math.floor(input.scheduleAt / 1000),
        unpublished_content_type: 'SCHEDULED',
      }
    : {};
  /** Chỉ bước này mới làm bài lên Trang, mất liên lạc ở đây là không chắc đã đăng hay chưa */
  const commit = async (fn: () => Promise<{ id: string }>): Promise<string> => {
    try {
      return (await guarded(fn)).id;
    } catch (err) {
      job.unsure = err instanceof FacebookError && err.isUnsure;
      throw err;
    }
  };

  if (video) {
    job.step = 'Đang tải video lên Facebook';
    const form = new FormData();
    if (input.message) form.append('description', input.message);
    for (const [k, v] of Object.entries(schedule)) form.append(k, String(v));
    form.append('source', await readUpload(video, MAX_VIDEO_MB), video.name || video.filename);
    job.postId = await commit(() =>
      graph(`${page.id}/videos`, {
        ...feedOptions(page),
        method: 'POST',
        host: 'video',
        form,
        timeoutMs: VIDEO_TIMEOUT_MS,
      })
    );
  } else {
    const media: Array<{ media_fbid: string }> = [];
    for (const [i, photo] of photos.entries()) {
      job.step = `Đang tải ảnh ${i + 1}/${photos.length}`;
      media.push({ media_fbid: await uploadPhoto(page, photo, Boolean(input.scheduleAt)) });
    }
    job.step = 'Đang đăng';
    const link = media.length ? '' : firstUrl(input.message);
    job.postId = await commit(() =>
      graph(`${page.id}/feed`, {
        ...feedOptions(page),
        method: 'POST',
        body: {
          ...(input.message ? { message: input.message } : {}),
          ...(link ? { link } : {}),
          ...(media.length ? { attached_media: media } : {}),
          ...schedule,
        },
      })
    );
  }

  if (input.firstComment.trim() && !input.scheduleAt) {
    job.step = 'Đang thêm bình luận đầu';
    await guarded(() =>
      graph(`${job.postId}/comments`, {
        ...feedOptions(page),
        method: 'POST',
        body: { message: input.firstComment.trim() },
      })
    ).catch((err) => {
      job.warning = `Bài đã đăng nhưng chưa thêm được bình luận đầu: ${(err as Error).message}`;
    });
  }
  job.step = '';
  job.state = 'done';
}

export async function uploadPhoto(
  page: FacebookPage,
  photo: UploadedFile,
  temporary: boolean
): Promise<string> {
  const form = new FormData();
  form.append('published', 'false');
  if (temporary) form.append('temporary', 'true');
  form.append('source', await readUpload(photo, MAX_PHOTO_MB), photo.name || photo.filename);
  const res = await guarded(() =>
    graph<{ id: string }>(`${page.id}/photos`, { ...feedOptions(page), method: 'POST', form })
  );
  return res.id;
}

export interface PostPatch {
  message?: string;
  scheduleAt?: number;
  publishNow?: boolean;
}

export async function updatePost(pageId: string, postId: string, patch: PostPatch): Promise<void> {
  const page = requirePage(pageId);
  assertGraphId(postId, 'Bài đăng');
  const body: Record<string, unknown> = {};
  if (patch.message !== undefined) {
    assertMessage(patch.message);
    body.message = patch.message.trim();
  }
  if (patch.publishNow) body.is_published = true;
  else if (patch.scheduleAt) {
    assertScheduleTime(patch.scheduleAt);
    body.scheduled_publish_time = Math.floor(patch.scheduleAt / 1000);
  }
  if (Object.keys(body).length === 0) throw new Error('Không có gì để đổi');
  await guarded(() => graph(postId, { ...feedOptions(page), method: 'POST', body }));
}

export async function deletePost(pageId: string, postId: string): Promise<void> {
  const page = requirePage(pageId);
  assertGraphId(postId, 'Bài đăng');
  await guarded(() => graph(postId, { ...feedOptions(page), method: 'DELETE' }));
}
