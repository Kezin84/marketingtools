import type { Component } from 'vue';
import {
  Clock,
  GalleryVerticalEnd,
  Heart,
  ListChecks,
  ShieldCheck,
  Sprout,
  SquarePen,
  UserPen,
} from 'lucide-vue-next';
import type {
  PlaybookRunDoc,
  PlaybookStepDef,
  PlaybookStepType,
  PlaybookTemplateDoc,
} from '@/types';
import { sayWhen } from '@/utils/composerDraft';
import { nickPost, readPost, sharedPost } from '@/utils/playbookPost';
import { readTelegramLink } from '@/utils/telegramLink';

/** Các loại việc xếp được vào chuỗi */
export const STEP_KINDS: Array<{
  type: PlaybookStepType;
  label: string;
  desc: string;
  icon: Component;
}> = [
  {
    type: 'post_group',
    label: 'Đăng bài vào nhóm',
    desc: 'Đăng ngay, hẹn giờ hoặc lặp lại',
    icon: SquarePen,
  },
  {
    type: 'post_story',
    label: 'Đăng Story',
    desc: 'Một ảnh chung, nhiều ảnh xoay vòng hoặc mỗi nick một ảnh',
    icon: GalleryVerticalEnd,
  },
  {
    type: 'seeding_link',
    label: 'Thả tim, bình luận',
    desc: 'Vào một link, hoặc vào bài vừa đăng ở việc trước',
    icon: Heart,
  },
  { type: 'wait', label: 'Nghỉ', desc: 'Nghỉ vài phút hoặc chờ tới giờ', icon: Clock },
  {
    type: 'warm_up',
    label: 'Nuôi nick',
    desc: 'Đọc tin và xem Story như người thật',
    icon: Sprout,
  },
  {
    type: 'health_check',
    label: 'Kiểm tra nick',
    desc: 'Hỏi Telegram xem nick có bị hạn chế không',
    icon: ShieldCheck,
  },
  {
    type: 'update_profile',
    label: 'Đổi thông tin nick',
    desc: 'Ảnh đại diện, tên, tên người dùng, giới thiệu',
    icon: UserPen,
  },
  {
    type: 'manual_sop',
    label: 'Việc làm tay',
    desc: 'Danh sách việc cần tự làm rồi đánh dấu',
    icon: ListChecks,
  },
];
export const kindOf = (type: PlaybookStepType) =>
  STEP_KINDS.find((k) => k.type === type) || STEP_KINDS[0]!;
export const newStepId = (): string =>
  `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

const FIRST: Record<PlaybookStepType, () => PlaybookStepDef['config']> = {
  health_check: () => ({ autoPauseOnRestrict: true }),
  warm_up: () => ({
    warmUpReadDialogsCount: 3,
    warmUpViewStoriesCount: 4,
    warmUpReactStories: false,
  }),
  update_profile: () => ({ firstName: '', lastName: '', username: '', bio: '', avatarMedia: null }),
  post_story: () => ({
    storyContentMode: 'shared',
    storyMedia: null,
    storyMediaPool: [],
    storyPoolStrategy: 'round_robin',
    storyPerAccountContent: {},
    storyCaptionHtml: '',
    storyPrivacy: 'all',
    storyPeriodHours: 24,
    storyPinned: false,
    storyNoforwards: false,
    storyCtaUrl: '',
  }),
  post_group: () => ({
    postContentMode: 'shared',
    postPerAccountContent: {},
    postPerAccountFallback: 'shared',
    postHtml: '',
    postAttachments: [],
    postTargets: [],
    postTargetChats: [],
    postLinkPreview: true,
    postSilent: false,
    postInvertMedia: false,
    postDispatchMode: 'now',
    postDelayMinSec: 25,
    postDelayMaxSec: 55,
  }),
  seeding_link: () => ({
    seedingLinkSource: 'fixed',
    seedingSourceStepId: '',
    seedingWaitForSourceMaxMin: 30,
    seedingLinkUrl: '',
    seedingInviteLink: '',
    seedingActionMode: 'both',
    seedingReactionEmojis: ['👍', '❤️', '🔥'],
    seedingReactionStrategy: 'random',
    seedingComments: ['{Bài viết hữu ích quá|Thông tin rất chi tiết}!'],
    seedingCommentStrategy: 'unique_round_robin',
    seedingAutoJoin: true,
    seedingSimulateTyping: true,
  }),
  wait: () => ({ waitMinutes: 30, waitUntilTime: '' }),
  manual_sop: () => ({
    sopChecklist: ['Kiểm tra lại thông tin trước khi qua việc tiếp'],
    sopCheckedIndices: [],
  }),
};
export function createStep(type: PlaybookStepType): PlaybookStepDef {
  const kind = kindOf(type);
  return {
    id: newStepId(),
    title: kind.label,
    description: kind.desc,
    type,
    executionMode: type === 'manual_sop' ? 'manual' : 'auto',
    accountScopeMode: 'all',
    accountScopeIds: [],
    delayAfterMinSec: 25,
    delayAfterMaxSec: 65,
    config: FIRST[type](),
  };
}

export function stepIsFor(step: PlaybookStepDef, accountId: string): boolean {
  const ids = step.accountScopeIds || [];
  if (step.accountScopeMode === 'include') return ids.includes(accountId);
  if (step.accountScopeMode === 'exclude') return !ids.includes(accountId);
  return true;
}
/** Nick nào làm việc này. Rỗng là mọi nick. */
export function sayScope(step: PlaybookStepDef, nameOf: (id: string) => string): string {
  const ids = step.accountScopeIds || [];
  const mode = step.accountScopeMode || 'all';
  if (mode === 'all') return '';
  if (!ids.length) return 'chưa chọn nick';
  const names = ids.length > 2 ? `${ids.length} nick` : ids.map(nameOf).join(', ');
  return mode === 'include' ? `chỉ ${names}` : `trừ ${names}`;
}
export const needsPress = (s: PlaybookStepDef): boolean =>
  s.executionMode === 'manual' || s.type === 'manual_sop';
export const usesLastPost = (s: PlaybookStepDef): boolean =>
  s.type === 'seeding_link' && s.config?.seedingLinkSource === 'from_batch_post';

const plain = (html?: string): string =>
  (html || '')
    .replace(/<br\s*\/?>|<\/(p|div)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const cut = (s: string, n = 44): string => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

/** Việc này làm gì, nói gọn. Có `accountId` thì nói phần của riêng nick đó. */
export function sayStep(step: PlaybookStepDef, accountId?: string): string {
  const c = step.config || {};
  if (step.type === 'health_check') {
    return c.autoPauseOnRestrict === false ? 'Chỉ kiểm tra' : 'Nick bị hạn chế thì tự dừng';
  }
  if (step.type === 'warm_up') {
    const parts = [
      `đọc ${c.warmUpReadDialogsCount ?? 3} cuộc trò chuyện`,
      `xem ${c.warmUpViewStoriesCount ?? 3} Story`,
      c.warmUpReactStories ? 'thả tim vài Story' : '',
    ].filter(Boolean);
    const said = parts.join(', ');
    return said[0]!.toUpperCase() + said.slice(1);
  }
  if (step.type === 'update_profile') {
    const parts = [
      c.avatarMedia?.filename && 'ảnh đại diện',
      (c.firstName || c.lastName) && `tên "${[c.firstName, c.lastName].filter(Boolean).join(' ')}"`,
      c.username && `@${c.username.replace(/^@+/, '')}`,
      c.bio && 'giới thiệu',
    ].filter(Boolean);
    return parts.length ? `Đổi ${parts.join(', ')}` : 'Chưa điền gì để đổi';
  }
  if (step.type === 'post_story') {
    const own = Object.entries(c.storyPerAccountContent || {});
    const hours = `hiện ${c.storyPeriodHours || 24} giờ`;
    if (c.storyContentMode === 'pool') {
      const n = c.storyMediaPool?.length || 0;
      return n ? `${n} ảnh, video xoay vòng, ${hours}` : 'Chưa có ảnh hoặc video';
    }
    const has = (id: string): boolean => Boolean(c.storyPerAccountContent?.[id]?.media?.filename);
    if (c.storyContentMode === 'per_account' && !(accountId && !has(accountId))) {
      if (accountId) return `Ảnh riêng của nick, ${hours}`;
      const n = own.filter(([id]) => has(id)).length;
      return n ? `${n} nick có ảnh riêng, ${hours}` : 'Chưa nick nào có ảnh';
    }
    if (!c.storyMedia?.filename) return 'Chưa có ảnh hoặc video';
    const words = cut(plain(c.storyCaptionHtml), 36);
    const what = c.storyMedia.kind === 'video' ? 'Video' : 'Ảnh';
    return `${words ? `"${words}"` : what}, ${hours}`;
  }
  if (step.type === 'post_group') {
    const mine = Boolean(accountId) && c.postContentMode === 'per_account';
    const o = mine ? nickPost(c, accountId!) : sharedPost(c);
    const all = c.postTargetsApplyToAllAccounts && c.postContentMode !== 'per_account';
    const n =
      (c.postTargets || []).filter(
        (t) => all || !accountId || !t.accountId || t.accountId === accountId
      ).length + ((mine ? o.targetChats : c.postTargetChats) || []).filter(Boolean).length;
    const draft = readPost(o);
    const words = cut(plain(draft.posts[0]?.html), 36);
    const own = Object.values(c.postPerAccountContent || {}).filter(
      (p) => plain(p.html) || p.attachments?.length || p.scriptPosts?.length
    ).length;
    const what =
      c.postContentMode === 'per_account' && !accountId
        ? `${own} nick có bài riêng`
        : draft.posts.length > 1
          ? `${draft.posts.length} bài thay nhau`
          : words
            ? `"${words}"`
            : draft.posts[0]?.attachments.length
              ? 'bài toàn ảnh'
              : 'chưa có bài';
    return [n ? `${n} nhóm` : 'Chưa chọn nhóm', what, sayWhen(draft).replace(/^Đ/, 'đ')].join(', ');
  }
  if (step.type === 'seeding_link') {
    const what = { both: 'thả tim và bình luận', react: 'thả tim', comment: 'bình luận' }[
      c.seedingActionMode || 'both'
    ];
    const said = what[0]!.toUpperCase() + what.slice(1);
    if (usesLastPost(step)) return `${said} vào bài vừa đăng ở việc trước`;
    const link = readTelegramLink(c.seedingLinkUrl || '');
    if (!link) return 'Chưa dán link bài viết';
    return link.ok ? `${said} vào ${link.label}` : link.label;
  }
  if (step.type === 'wait') {
    if (c.waitUntilTime) return `Chờ tới ${c.waitUntilTime}`;
    if (Number(c.waitMinMinutes) > 0 && Number(c.waitMaxMinutes) > 0) {
      return `Nghỉ ${c.waitMinMinutes} tới ${c.waitMaxMinutes} phút`;
    }
    return `Nghỉ ${c.waitMinutes ?? 30} phút`;
  }
  const list = c.sopChecklist || [];
  const ticked = (c.sopCheckedIndices || []).length;
  return !list.length
    ? 'Chưa ghi việc nào'
    : ticked
      ? `Đã làm ${ticked}/${list.length} mục`
      : `${list.length} mục cần làm`;
}

/** Nick đã được nhắc tới trong chuỗi, để chọn sẵn khi chạy */
export function nicksInside(tpl: Pick<PlaybookTemplateDoc, 'steps'>, known: Set<string>): string[] {
  const out = new Set<string>();
  const add = (id?: string): void => {
    if (id && known.has(id)) out.add(id);
  };
  for (const s of tpl.steps) {
    const c = s.config || {};
    if (s.accountScopeMode === 'include') s.accountScopeIds?.forEach(add);
    if (s.type === 'post_group') {
      c.postTargets?.forEach((t) => add(t.accountId));
      if (c.postContentMode === 'per_account') {
        for (const [id, o] of Object.entries(c.postPerAccountContent || {})) {
          if (plain(o.html) || o.attachments?.length || o.scriptPosts?.length) add(id);
        }
      }
    }
    if (s.type === 'post_story' && c.storyContentMode === 'per_account') {
      for (const [id, o] of Object.entries(c.storyPerAccountContent || {})) {
        if (o.media?.filename) add(id);
      }
    }
  }
  return [...out];
}

/** Một lần bấm Chạy, gồm nhiều nick */
export interface RunGroup {
  id: string;
  name: string;
  runs: PlaybookRunDoc[];
  status: PlaybookRunDoc['status'];
  at: number;
  /** 0 tới 100 */
  percent: number;
}
const FIRST_SEEN: Array<PlaybookRunDoc['status']> = [
  'awaiting_approval',
  'running',
  'failed',
  'paused',
  'completed',
  'cancelled',
];
export const runIsLive = (s: PlaybookRunDoc['status']): boolean =>
  s === 'running' || s === 'paused' || s === 'awaiting_approval';
export function groupRuns(runs: PlaybookRunDoc[]): RunGroup[] {
  const by = new Map<string, PlaybookRunDoc[]>();
  for (const r of runs) {
    const key = r.batchId || r.id;
    by.set(key, [...(by.get(key) || []), r]);
  }
  return [...by]
    .map(([id, list]) => {
      const total = list.reduce((n, r) => n + r.stepsSnapshot.length, 0);
      const done = list.reduce(
        (n, r) => n + Math.min(r.currentStepIndex, r.stepsSnapshot.length),
        0
      );
      return {
        id,
        name: list[0]!.templateName,
        runs: [...list].sort((a, b) => (a.accountIndex ?? 0) - (b.accountIndex ?? 0)),
        status: FIRST_SEEN.find((s) => list.some((r) => r.status === s)) || 'completed',
        at: Math.max(...list.map((r) => r.createdAt)),
        percent: total ? (done / total) * 100 : 0,
      };
    })
    .sort((a, b) => b.at - a.at);
}
