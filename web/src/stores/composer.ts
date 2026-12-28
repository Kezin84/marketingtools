import { defineStore } from 'pinia';
import { computed, reactive, ref } from 'vue';
import { useAccountsStore } from '@/stores/accounts';
import { usePostRunsStore } from '@/stores/postRuns';
import { useSchedulesStore } from '@/stores/schedules';
import type {
  CampaignTarget,
  PostingScriptAccountData,
  PostingScriptDoc,
  PostScriptItem,
} from '@/types';
import {
  createDefaultComposerDraft,
  createEmptyScriptPost,
  draftHasContent,
  draftToPostingScriptData,
  getValidDraftPosts,
  postingScriptDataToDraft,
  type ComposerDraftConfig,
} from '@/utils/composerDraft';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { firstLine } from '@/utils/postCalendar';
import {
  campaignOf,
  gapOf,
  jobsOf,
  postFromHere,
  unitProblem,
  type HereProgress,
  type PostUnit,
} from '@/utils/postPlan';
import { toLocalDateTimeInput } from '@/utils/time';

export const targetKey = (t: CampaignTarget): string =>
  `${t.accountId}__${t.chatId}__${t.topMsgId ?? ''}`;

/** Bài Telegram đang soạn: giữ ở đây để đi qua trang khác quay lại vẫn còn. */
export const useComposerStore = defineStore('composer', () => {
  const accounts = useAccountsStore();
  const schedules = useSchedulesStore();
  const runs = usePostRunsStore();

  /** Cùng một nhóm mà nhiều nick chọn thì nick nào cũng đăng */
  const targets = ref<CampaignTarget[]>([]);
  const own = ref(false);
  const fallback = ref<'shared' | 'skip'>('shared');
  const shared = reactive<ComposerDraftConfig>(createDefaultComposerDraft());
  const drafts = reactive<Record<string, ComposerDraftConfig>>({});
  /** Mỗi nick một bài: đang soạn cho nick nào */
  const editing = ref('');
  const setId = ref('');

  const nicks = computed(() => [...new Set(targets.value.map((t) => t.accountId))]);
  const countOf = (id: string): number => targets.value.filter((t) => t.accountId === id).length;
  const nickName = (id: string): string => accounts.getAccountById(id)?.nick || 'Nick đã xoá';
  const editingNick = computed(() =>
    own.value
      ? editing.value ||
        nicks.value[0] ||
        accounts.onlineAccounts[0]?.id ||
        accounts.orderedAccounts[0]?.id ||
        ''
      : ''
  );
  const draftOf = (id: string): ComposerDraftConfig =>
    (drafts[id] ??= createDefaultComposerDraft());
  const draft = computed<ComposerDraftConfig>(() => {
    if (!editingNick.value) return shared;
    draftOf(editingNick.value);
    return drafts[editingNick.value];
  });
  const post = computed<PostScriptItem>(() => {
    const d = draft.value;
    if (!d.posts.length) d.posts = [createEmptyScriptPost()];
    return d.posts[Math.max(0, Math.min(d.posts.length - 1, d.activePostIndex))];
  });
  const hasOwn = (id: string): boolean => draftHasContent(drafts[id]);

  // ---- Nhóm ----
  function toggle(t: CampaignTarget): void {
    const key = targetKey(t);
    const rest = targets.value.filter((x) => targetKey(x) !== key);
    targets.value = rest.length === targets.value.length ? [...rest, t] : rest;
  }
  function add(list: CampaignTarget[]): void {
    const known = new Set(targets.value.map(targetKey));
    targets.value = [...targets.value, ...list.filter((t) => !known.has(targetKey(t)))];
  }
  function drop(list: CampaignTarget[]): void {
    const gone = new Set(list.map(targetKey));
    targets.value = targets.value.filter((t) => !gone.has(targetKey(t)));
  }
  const clearNick = (id: string): void => {
    targets.value = targets.value.filter((t) => t.accountId !== id);
  };

  // ---- Bộ đã lưu ----
  const chosen = computed(() => new Set(targets.value.map(targetKey)));
  const setOn = (s: PostingScriptDoc): boolean =>
    s.targets.length > 0 && s.targets.every((t) => chosen.value.has(targetKey(t)));
  /** Bấm một bộ thì thêm nhóm của bộ đó, bấm lần nữa thì bỏ, không đụng tới bài và giờ */
  function toggleSet(s: PostingScriptDoc): void {
    if (!setOn(s)) return add(s.targets.map((t) => ({ ...t })));
    // Nhóm còn nằm trong bộ khác đang chọn thì giữ lại
    const kept = new Set(
      schedules.postingScripts
        .filter((x) => x.id !== s.id && setOn(x))
        .flatMap((x) => x.targets.map(targetKey))
    );
    drop(s.targets.filter((t) => !kept.has(targetKey(t))));
  }
  async function saveSet(name: string, nick: string, id?: string): Promise<void> {
    const list = nick && !own.value ? targets.value.filter((t) => t.accountId === nick) : [];
    const picked = list.length ? list : [...targets.value];
    const perAccountData: Record<string, PostingScriptAccountData> = {};
    if (own.value) {
      for (const [aid, d] of Object.entries(drafts)) {
        if (draftHasContent(d) || picked.some((t) => t.accountId === aid))
          perAccountData[aid] = draftToPostingScriptData(d);
      }
    }
    setId.value = await schedules.savePostingScript(
      {
        name,
        accountId: nick || null,
        contentScope: own.value ? 'per_account' : 'shared',
        perAccountFallback: fallback.value,
        targets: picked,
        sharedData: draftToPostingScriptData(own.value && drafts[nick] ? drafts[nick] : shared),
        ...(Object.keys(perAccountData).length ? { perAccountData } : {}),
      },
      id
    );
  }
  function useSet(s: PostingScriptDoc, keepPosts: boolean): void {
    if (s.targets.length) targets.value = s.targets.map((t) => ({ ...t }));
    own.value = Boolean(s.contentScope === 'per_account' && s.perAccountData);
    Object.assign(
      shared,
      postingScriptDataToDraft(s.sharedData, keepPosts ? shared.posts : undefined)
    );
    if (own.value) {
      fallback.value = s.perAccountFallback || 'shared';
      for (const [id, data] of Object.entries(s.perAccountData!))
        drafts[id] = postingScriptDataToDraft(data, keepPosts ? drafts[id]?.posts : undefined);
    }
    setId.value = s.id;
  }

  // ---- Đăng ----
  const plan = computed<{ units: PostUnit[]; skipped: string[] }>(() => {
    if (!own.value) {
      return {
        units: [
          {
            account: '',
            nick: '',
            draft: shared,
            posts: getValidDraftPosts(shared),
            targets: targets.value,
          },
        ],
        skipped: [],
      };
    }
    const units: PostUnit[] = [];
    const skipped: string[] = [];
    for (const id of nicks.value) {
      const d = hasOwn(id)
        ? drafts[id]
        : fallback.value === 'shared' && draftHasContent(shared)
          ? shared
          : null;
      if (!d) skipped.push(nickName(id));
      else
        units.push({
          account: id,
          nick: nickName(id),
          draft: d,
          posts: getValidDraftPosts(d),
          targets: targets.value.filter((t) => t.accountId === id),
        });
    }
    return { units, skipped };
  });
  /** tick để các giờ hẹn vừa trôi qua được tính lại */
  function problem(tick = 0): string {
    void tick;
    if (!targets.value.length) return 'Chưa chọn nhóm nào.';
    const { units } = plan.value;
    if (!units.length) return 'Chưa nick nào có bài để đăng.';
    for (const u of units) {
      const nick = u.account || u.targets[0]?.accountId || '';
      const why = unitProblem(u, Boolean(accounts.getAccountById(nick)?.isPremium));
      if (why) return why;
    }
    return '';
  }

  const sending = ref(false);
  const here = ref<HereProgress | null>(null);
  let halt = false;
  const stopHere = (): void => void (halt = true);
  /** Bấm lại sau khi mất mạng thì vẫn là đợt cũ, không đăng hai lần */
  const tickets = new Map<string, string>();

  /** Trả về mã đợt vừa tạo trên điện thoại, và số lịch lặp đã bật */
  async function submit(): Promise<{ runs: string[]; loops: number; here: boolean }> {
    const out = { runs: [] as string[], loops: 0, here: false };
    if (sending.value) return out;
    sending.value = true;
    halt = false;
    const errors: string[] = [];
    try {
      for (const u of plan.value.units) {
        const first = u.posts[0];
        const groups = `${u.targets[0].chatTitle}${u.targets.length > 1 ? ` và ${u.targets.length - 1} nhóm` : ''}`;
        const title = first.label?.trim() || firstLine(first.html).slice(0, 80);
        if (u.draft.dispatchMode === 'recurring_campaign') {
          const c = campaignOf(u);
          if (!c) {
            errors.push('Không có lần đăng nào trong khoảng ngày đã chọn.');
            continue;
          }
          await schedules.saveCampaign({ ...c, name: c.name || title || groups });
          out.loops++;
          continue;
        }
        const jobs = jobsOf(u);
        const { min, max } = gapOf(u.draft);
        const ticket = JSON.stringify([
          u.posts,
          u.targets,
          u.draft.dispatchMode,
          u.draft.nativeDateTime,
          min,
          max,
        ]);
        const id = tickets.get(ticket) || crypto.randomUUID();
        tickets.set(ticket, id);
        try {
          const run = await runs.create({
            id,
            name: title || groups,
            posts: u.posts,
            targets: jobs.map(({ target: t, post: n, plan: at }) => ({
              account: t.accountId,
              chat: t.chatId,
              title: t.chatTitle,
              topic: t.topMsgId ?? null,
              topicTitle: t.topicTitle || '',
              post: n,
              plan: at,
            })),
            minSec: min,
            maxSec: max,
            repeatSec: u.draft.nativeSubMode === 'single' ? u.draft.nativeRepeatSec : 0,
          });
          tickets.delete(ticket);
          out.runs.push(run.id);
        } catch (err) {
          if (!(err instanceof WorkerOutdatedError)) throw err;
          out.here = true;
          errors.push(
            ...(await postFromHere(
              u,
              jobs,
              (p) => (here.value = p),
              () => halt
            ))
          );
        }
      }
      if (errors.length) throw new Error(errors.slice(0, 4).join(' '));
      if (!own.value) {
        shared.posts = [createEmptyScriptPost()];
        shared.activePostIndex = 0;
        shared.campaignName = '';
      }
      return out;
    } finally {
      sending.value = false;
      here.value = null;
    }
  }

  /** Mở trang mà giờ hẹn cũ đã qua thì dời lên, khỏi báo lỗi ngay lúc vừa vào */
  function freshen(): void {
    for (const d of [shared, ...Object.values(drafts)]) {
      if (new Date(d.nativeDateTime).getTime() > Date.now() + 2 * 60_000) continue;
      d.nativeDateTime = toLocalDateTimeInput(new Date(Date.now() + 30 * 60_000));
    }
  }
  /** Soạn bài mới giống một bài đã có */
  function copyPosts(posts: PostScriptItem[], list: CampaignTarget[]): void {
    own.value = false;
    shared.posts = posts.map((p) => ({ ...createEmptyScriptPost(p.label), ...p }));
    shared.activePostIndex = 0;
    targets.value = [];
    add(list);
  }

  return {
    targets,
    own,
    fallback,
    shared,
    drafts,
    editing,
    editingNick,
    setId,
    nicks,
    draft,
    post,
    plan,
    sending,
    here,
    countOf,
    nickName,
    draftOf,
    hasOwn,
    toggle,
    add,
    drop,
    clearNick,
    setOn,
    toggleSet,
    saveSet,
    useSet,
    problem,
    submit,
    stopHere,
    freshen,
    copyPosts,
  };
});
