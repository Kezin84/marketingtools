import crypto from 'node:crypto';
import { wait } from '../autoReply/plainSend';
import { buildBrowserDocumentHeaders, personalHttpRequest } from './facebookHttp';
import type { PersonalAccountRecord } from './facebookPersonalStore';
import { cleanPostUrl, commentTiming, exclusive, pickStory } from './personalComments';
import {
  dig,
  errorOf,
  mutate,
  mutationError,
  openPage,
  openSession,
  relayVars,
} from './personalWeb';
import {
  embeddedData,
  findNewFriends,
  judgeInvite,
  mergePeople,
  NO_PROFILE,
  pageVariables,
  profileUrl,
  readCommenters,
  readGroupName,
  readLists,
  readProfile,
  readSharers,
  relationOf,
  type FoundPerson,
  type PeopleList,
} from './peopleParse';

/** Đọc người trong nhóm, dưới bài viết và gửi lời mời kết bạn bằng cookie của nick, chạy trên điện thoại. */

type Obj = Record<string, unknown>;
type Lines = Obj[];

// Lấy từ mã nguồn trang web Facebook ngày 2027-01-01. Facebook đổi thì tự tìm lại trong trang đang mở.
const DOC_IDS: Record<string, string> = {
  CommentsListComponentsPaginationQuery: '28308743072135464',
  CometUFIReactionsDialogTabContentRefetchQuery: '29941784788840948',
  CometResharesFeedPaginationQuery: '29848470614764315',
  FriendingCometFriendRequestSendMutation: '40863887286590881',
};
const FLAGS = relayVars({
  CometFeedStory_enable_reactor_facepile: false,
  CometFeedStory_enable_post_permalink_white_space_click: false,
  CometUFICommentActionLinksRewriteEnabled: false,
  IsWorkUser: false,
  CometUFICommentAvatarStickerAnimatedImage: false,
  CometUFICommentActionLinkStableIDs: false,
  ShowWorkplaceAgentAttribution: false,
  GHLShouldChangeSponsoredDataFieldName: false,
  TestPilotShouldIncludeDemoAdUseCase: false,
  FBReels_deprecate_short_form_video_context_gk: false,
  GHLShouldChangeAdIdFieldName: false,
  CometUFI_dedicated_comment_routable_dialog_gk: false,
  FBReels_enable_view_dubbed_audio_type_gk: false,
  CometFeedShareMedia_shouldPrefetchShareImage: false,
  CometImmersivePhotoCanUserDisable3DMotion: false,
  WorkCometIsEmployeeGKProvider: false,
  IsMergQAPolls: false,
  FBReelsMediaFooter_comet_enable_reels_ads_gk: false,
  CometUFIReactionsEnableShortName: false,
  CometUFICommentAutoTranslationType: 'ORIGINAL',
  GeminiUFISaveToKnowledgeHubGK: false,
  CometUFIShareActionMigration: false,
  CometUFISingleLineUFI: false,
  relay_provider_comet_ufi_ssr_seo_defer: false,
});
const ALL_COMMENTS = 'RANKED_UNFILTERED_CHRONOLOGICAL_REPLIES_INTENT_V1';
const FIND_MS = 60_000;
/** Một nguồn đọc tối đa chừng này trang, để không chạy mãi */
const MAX_PAGES = 400;

const rest = (): Promise<void> =>
  wait(commentTiming.minGap + Math.random() * (commentTiming.maxGap - commentTiming.minGap));

/** Người dùng bấm dừng */
export class StoppedError extends Error {}
/** Lỗi do riêng người này, không phải do nick */
export class PersonError extends Error {}

/** Mã các lệnh trong mã nguồn mà trang đang nạp. Không gửi cookie ra ngoài facebook.com. */
async function findOps(
  rec: PersonalAccountRecord,
  html: string,
  want: RegExp
): Promise<Map<string, string>> {
  const urls = [
    ...new Set(
      [
        ...html
          .replaceAll('\\/', '/')
          .matchAll(/https:\/\/static\.xx\.fbcdn\.net\/rsrc\.php\/[^"'\\ <>]+?\.js[^"'\\ <>]*/g),
      ].map((m) => m[0].replaceAll('&amp;', '&'))
    ),
  ];
  const headers = buildBrowserDocumentHeaders(rec.userAgent, {});
  const found = new Map<string, string>();
  const until = Date.now() + FIND_MS;
  const next = async (): Promise<void> => {
    for (let url = urls.shift(); url && Date.now() < until; url = urls.shift()) {
      try {
        const { body } = await personalHttpRequest(url, {
          headers,
          proxy: rec.proxy,
          timeoutMs: 15_000,
        });
        for (const m of body
          .toString('utf8')
          .matchAll(
            /__d\("(\w+)_facebookRelayOperation",\[\],\(?function\([^)]*\)\{[^}]*?exports="(\d+)"/g
          )) {
          if (want.test(m[1]!)) found.set(m[1]!, m[2]!);
        }
      } catch {
        // Hỏng một tệp thì tìm ở tệp khác
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, next));
  return found;
}

const changed = (lines: Lines): boolean => /đã đổi trang web/.test(errorOf(lines));

/** Gọi một lệnh đọc. Mã lệnh cũ thì tìm mã mới trong trang rồi gọi lại một lần. */
async function read(
  rec: PersonalAccountRecord,
  html: string,
  name: string,
  variables: Obj
): Promise<{ lines: Lines; error: string }> {
  let { lines } = await mutate(rec, name, DOC_IDS[name]!, variables);
  if (changed(lines)) {
    const id = (await findOps(rec, html, new RegExp(`^${name}$`))).get(name);
    if (id && id !== DOC_IDS[name]) {
      DOC_IDS[name] = id;
      ({ lines } = await mutate(rec, name, id, variables));
    }
  }
  return { lines, error: errorOf(lines) };
}

export interface ScanSink {
  /** Trả về false khi người dùng đã bấm dừng */
  add(people: FoundPerson[]): boolean;
  hidden(ids: string[]): void;
  note(text: string): void;
  /** Đang làm gì, để hiện trên màn hình */
  step(text: string): void;
}
export interface PostWants {
  comments: boolean;
  reactions: boolean;
  shares: boolean;
}

/** Lỗi khiến cả lượt quét phải dừng, không chỉ phần đang đọc */
const FATAL = /tạm chặn|xác minh|đăng xuất|đăng nhập|cookie|mã phiên/i;

/** Trả về đoạn đầu của bài */
export function scanPost(
  nickId: string,
  rawUrl: string,
  wants: PostWants,
  sink: ScanSink
): Promise<string> {
  const url = cleanPostUrl(rawUrl);
  return exclusive(nickId, async () => {
    sink.step('Đang mở bài');
    const rec = await openSession(nickId);
    await rest();
    const { html, finalUrl } = await openPage(nickId, url);
    const story = pickStory(
      html,
      rec.uid,
      /\/(?:posts|permalink)\/(\d+)/.exec(finalUrl)?.[1] || '',
      finalUrl
    );
    const root = embeddedData(html);
    const flags = { ...FLAGS, ...pageVariables(root).flags };
    const { feedbackId } = story;
    const add = (people: FoundPerson[]): void => {
      if (!sink.add(people)) throw new StoppedError('Đã dừng');
    };
    const part = async (label: string, fn: () => Promise<string>): Promise<void> => {
      sink.step(label);
      try {
        const note = await fn();
        if (note) sink.note(note);
      } catch (err) {
        const { message } = err as Error;
        if (err instanceof StoppedError || FATAL.test(message)) throw err;
        sink.note(`${label.replace('Đang đọc', 'Đọc')} chưa hết: ${message}`);
      }
    };

    if (wants.comments) {
      await part('Đang đọc bình luận', async () => {
        const first = readCommenters(root);
        sink.hidden(first.hidden);
        add(first.people);
        const ask = (cursor: string | null, intent: string | null) =>
          read(rec, html, 'CommentsListComponentsPaginationQuery', {
            commentsAfterCount: -1,
            commentsAfterCursor: cursor,
            commentsBeforeCount: null,
            commentsBeforeCursor: null,
            commentsIntentToken: intent,
            feedLocation: story.groupId ? 'GROUP_PERMALINK' : 'PERMALINK',
            focusCommentID: null,
            scale: 1,
            useDefaultActor: false,
            id: feedbackId,
            ...flags,
          });
        // Kiểu "Tất cả bình luận" đầy đủ hơn. Bài nào không có kiểu đó thì đọc tiếp theo kiểu mặc định.
        let intent: string | null = ALL_COMMENTS;
        let cursor: string | null = null;
        for (let i = 0; i < MAX_PAGES; i++) {
          await rest();
          const { lines, error } = await ask(cursor, intent);
          const got = readCommenters(lines);
          if (i === 0 && intent && !got.count) {
            if (!first.page?.more) return error && first.count ? '' : error;
            intent = null;
            cursor = first.page.cursor;
            continue;
          }
          if (error && !got.count) return `Đọc bình luận chưa hết: ${error}`;
          sink.hidden(got.hidden);
          add(got.people);
          if (!got.page?.more || !got.page.cursor || got.page.cursor === cursor) return '';
          cursor = got.page.cursor;
        }
        return 'Bài có quá nhiều bình luận nên dừng giữa chừng.';
      });
    }

    if (wants.reactions) {
      await part('Đang đọc cảm xúc', async () => {
        let cursor: string | null = null;
        for (let i = 0; i < MAX_PAGES; i++) {
          await rest();
          const { lines, error } = await read(
            rec,
            html,
            'CometUFIReactionsDialogTabContentRefetchQuery',
            {
              count: 10,
              cursor,
              feedbackTargetID: feedbackId,
              nameQuery: null,
              reactionID: null,
              scale: 1,
              id: feedbackId,
              ...flags,
            }
          );
          const list = readLists(lines, 'reaction').find((l) => l.key === 'reactors');
          if (!list) return `Đọc cảm xúc chưa được: ${error || 'Facebook không trả về danh sách.'}`;
          add(list.people);
          if (!list.page?.more || !list.page.cursor || list.page.cursor === cursor) return '';
          cursor = list.page.cursor;
        }
        return 'Bài có quá nhiều cảm xúc nên dừng giữa chừng.';
      });
    }

    if (wants.shares) {
      await part('Đang đọc người chia sẻ', async () => {
        let cursor: string | null = null;
        for (let i = 0; i < MAX_PAGES; i++) {
          await rest();
          const { lines, error } = await read(rec, html, 'CometResharesFeedPaginationQuery', {
            count: 5,
            cursor,
            feedLocation: 'SHARE_OVERLAY',
            feedbackSource: 1,
            focusCommentID: null,
            privacySelectorRenderLocation: 'COMET_STREAM',
            referringStoryRenderLocation: null,
            renderLocation: 'reshares_dialog',
            scale: 1,
            useDefaultActor: false,
            id: feedbackId,
            ...flags,
          });
          const got = readSharers(lines);
          if (error && !got.people.length) return `Đọc người chia sẻ chưa được: ${error}`;
          add(got.people);
          if (!got.page?.more || !got.page.cursor || got.page.cursor === cursor) return '';
          cursor = got.page.cursor;
        }
        return 'Bài có quá nhiều lượt chia sẻ nên dừng giữa chừng.';
      });
    }
    return story.text.replace(/\s+/g, ' ').trim().slice(0, 80);
  });
}

// ---- Thành viên nhóm ----

/** new_forum_members -> NewForumMembers */
const camel = (key: string): string =>
  key.replace(/(^|_)([a-z])/g, (_, __, c: string) => c.toUpperCase());
/** Các lệnh lật trang của trang Thành viên tìm được gần nhất */
let memberOps = new Map<string, string>();

/** Lệnh hợp nhất với danh sách đứng trước. Không khớp tên thì vẫn thử vài lệnh, lệnh đọc nên không hại gì. */
function rankOps(key: string): string[] {
  const words = key.split('_').filter((w) => w.length > 2 && w !== 'members' && w !== 'group');
  const score = (name: string): number =>
    (name.includes(camel(key)) ? 10 : 0) +
    words.filter((w) => name.toLowerCase().includes(w)).length;
  return [...memberOps.keys()]
    .map((name) => ({ name, s: score(name) }))
    .sort((a, b) => b.s - a.s || a.name.length - b.name.length)
    .slice(0, 4)
    .map((x) => x.name);
}

const listRank = (l: PeopleList): number =>
  /new|recent|paginated|all/i.test(l.key) ? 0 : /friend|common|mutual/i.test(l.key) ? 2 : 1;

/** Trả về tên nhóm */
export function scanGroup(
  nickId: string,
  slug: string,
  limit: number,
  sink: ScanSink
): Promise<string> {
  return exclusive(nickId, async () => {
    sink.step('Đang mở nhóm');
    const rec = await openSession(nickId);
    await rest();
    const { html } = await openPage(nickId, `https://www.facebook.com/groups/${slug}/members`);
    const root = embeddedData(html);
    const vars = pageVariables(root);
    const groupId = vars.groupId || (/^\d+$/.test(slug) ? slug : '');
    const name = readGroupName(root, groupId);
    const got = new Map<string, FoundPerson>();
    const add = (people: FoundPerson[]): number => {
      const others = people.filter((p) => p.uid !== rec.uid);
      const fresh = mergePeople(got, others);
      if (!sink.add(others)) throw new StoppedError('Đã dừng');
      return fresh;
    };
    const full = (): boolean => [...got.values()].filter((p) => !p.admin).length >= limit;

    sink.step('Đang đọc thành viên');
    const lists = readLists(root, 'member').filter((l) => l.people.length > 0);
    // Quản trị viên trước, để người vừa là quản trị vừa là thành viên được đánh dấu đúng
    for (const l of lists.sort((a, b) => Number(b.people[0]!.admin) - Number(a.people[0]!.admin))) {
      add(l.people);
    }
    if (!got.size) {
      throw new Error(
        'Facebook không cho nick này xem thành viên. Nick phải ở trong nhóm, và nhóm phải cho xem thành viên.'
      );
    }
    const open = lists
      .filter((l) => l.page?.more && !l.people[0]!.admin)
      .sort((a, b) => listRank(a) - listRank(b));
    if (!open.length) return name;
    if (!memberOps.size) {
      sink.step('Đang tìm cách xem tiếp');
      memberOps = await findOps(
        rec,
        html,
        /^GroupsComet(?!.*(?:Pending|Request|Invite|Question|Blocked|Greeting|Admin|Moderator)).*Member.*(?:Refetch|Pagination)Query$/
      );
      sink.step('Đang đọc thành viên');
    }
    if (!memberOps.size) {
      sink.note(
        'Facebook vừa đổi trang thành viên nên chỉ lấy được những người hiện sẵn. Hãy quét nhóm này bằng Trình duyệt ảo.'
      );
      return name;
    }

    let worked = false;
    let last = '';
    for (const list of open) {
      let page = list.page!;
      let op = '';
      for (let i = 0; i < MAX_PAGES && page.more && page.cursor && !full(); i++) {
        let next: PeopleList | undefined;
        for (const tryOp of op ? [op] : rankOps(list.key)) {
          await rest();
          const { lines } = await mutate(rec, tryOp, memberOps.get(tryOp)!, {
            count: 10,
            cursor: page.cursor,
            groupID: groupId,
            recruitingGroupFilterNonCompliant: false,
            scale: 1,
            id: groupId,
            ...FLAGS,
            ...vars.flags,
          });
          last = errorOf(lines) || last;
          if (FATAL.test(last)) throw new Error(last);
          next = readLists(lines, 'member').find((l) => l.key === list.key && l.people.length > 0);
          if (next) {
            op = tryOp;
            break;
          }
        }
        if (!next) break;
        worked = true;
        const fresh = add(next.people);
        if (!next.page || next.page.cursor === page.cursor || (!fresh && i > 3)) break;
        page = next.page;
      }
      if (full()) break;
    }
    if (!worked) {
      memberOps = new Map();
      sink.note(
        `Chỉ lấy được những người hiện sẵn, chưa xem tiếp được${last ? ` (${last})` : ''}. Hãy thử quét nhóm này bằng Trình duyệt ảo.`
      );
    } else if (!full()) {
      sink.note('Facebook chỉ cho xem tới đây. Nhóm đông thường không cho xem hết.');
    }
    return name;
  });
}

// ---- Kết bạn ----

export interface InviteTarget {
  uid: string;
  /** Trang cá nhân, khi người dùng chỉ đưa tên người dùng */
  url: string;
}
/** already = đã là bạn hoặc đã gửi lời mời từ trước, không gửi thêm */
export interface InviteResult {
  state: 'sent' | 'friend' | 'already';
  uid: string;
  name: string;
  avatar: string;
  note: string;
}

/** Mở trang cá nhân, xem có mời được không rồi mới gửi. Chỉ gửi một lần. */
export function sendInvite(
  nickId: string,
  target: InviteTarget,
  /** Biết chắc là ai rồi, trả về lý do nếu không nên mời */
  veto: (uid: string) => string
): Promise<InviteResult> {
  return exclusive(nickId, async () => {
    const rec = await openSession(nickId);
    await rest();
    const url = target.url || profileUrl(target.uid);
    const { html } = await openPage(nickId, url);
    const root = embeddedData(html);
    const who = readProfile(root, rec.uid, target.uid);
    if (!who) throw new PersonError(NO_PROFILE);
    const done = (state: InviteResult['state'], note = ''): InviteResult => ({
      state,
      uid: who.uid,
      name: who.name,
      avatar: who.avatar,
      note,
    });
    const why = veto(who.uid);
    if (why) return done('already', why);
    const { already, person, error } = judgeInvite(who.relation);
    if (already) return done('already', already);
    if (person) throw new PersonError(person);
    if (error) throw new Error(error);

    // Dừng xem trang một chút như người thật rồi mới gửi
    await wait(commentTiming.minGap * 2 + Math.random() * commentTiming.maxGap * 2);
    const name = 'FriendingCometFriendRequestSendMutation';
    const send = () =>
      mutate(rec, name, DOC_IDS[name]!, {
        input: {
          client_mutation_id: '1',
          actor_id: rec.uid,
          attribution_id_v2: null,
          click_correlation_id: crypto.randomUUID(),
          click_proof_validation_result: null,
          friend_requestee_ids: [who.uid],
          friending_channel: 'PROFILE_BUTTON',
          warn_ack_for_ids: [],
        },
        scale: 1,
      });
    let { lines, res } = await send();
    if (changed(lines)) {
      // Facebook không biết lệnh này nên chắc chắn chưa gửi, tìm mã mới rồi gửi lại được
      const id = (await findOps(rec, html, new RegExp(`^${name}$`))).get(name);
      if (id && id !== DOC_IDS[name]) {
        DOC_IDS[name] = id;
        ({ lines, res } = await send());
      }
    }
    const list = lines
      .map((l) => dig(l, 'data', 'friend_request_send', 'friend_requestees'))
      .find(Array.isArray) as unknown[] | undefined;
    const now = relationOf(
      dig(
        list?.find((x) => dig(x, 'id') === who.uid),
        'friendship_status'
      )
    );
    if (now === 'friends') return done('friend');
    if (now === 'sent') return done('sent');
    throw mutationError(lines, res);
  });
}

/** Ai trong số những người đã mời vừa thành bạn bè, đọc ở mục bạn bè mới thêm của chính nick */
export function readNewFriends(nickId: string, invited: string[]): Promise<string[]> {
  return exclusive(nickId, async () => {
    const rec = await openSession(nickId);
    await rest();
    const { html } = await openPage(
      nickId,
      `https://www.facebook.com/profile.php?id=${rec.uid}&sk=friends_recent`
    );
    return findNewFriends(embeddedData(html), invited);
  });
}
