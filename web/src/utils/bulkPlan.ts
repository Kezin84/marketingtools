import { computed, onBeforeUnmount, ref, type ComputedRef, type Ref } from 'vue';
import { useBulkDmStore } from '@/stores/bulkDm';
import { useCrmStore } from '@/stores/crm';
import { isFilled, MANY, type BulkForm, type BulkNick, type BulkVariant } from '@/utils/bulkForm';
import type { BulkPeople } from '@/utils/bulkPeople';
import type { CrmPlatform } from '@/utils/crmTarget';
import { outreachApi } from '@/utils/outreachApi';
import { getTelegramCharLimit, sentLength } from '@/utils/telegramFormat';

/** Đợt này gửi bằng nick nào, mất bao lâu, còn thiếu gì, và bấm gửi. */
export interface BulkLimits {
  /** Số giây nghỉ ít nhất */
  minGap: number;
  maxGap: number;
  /** Mỗi nick một lượt tối đa bấy nhiêu người */
  maxEach: number;
  /** Mỗi nick trong 24 giờ, 0 = không giới hạn */
  dayMax: number;
  maxPeople: number;
}
const AHEAD = 60 * 24 * 3600_000;

export function useBulkPlan(
  platform: Ref<CrmPlatform>,
  account: Ref<string>,
  nicks: Ref<BulkNick[]>,
  form: ComputedRef<BulkForm>,
  people: BulkPeople,
  modern: Ref<boolean>,
  limits: Ref<BulkLimits>,
  premium: Ref<boolean>
) {
  const crm = useCrmStore();
  const bulkDm = useBulkDmStore();
  const now = ref(Date.now());
  const clock = window.setInterval(() => (now.value = Date.now()), 20_000);
  onBeforeUnmount(() => window.clearInterval(clock));

  const list = computed(() => people.result.value.people);
  /** Khách đã có nick riêng: từ hồ sơ, cuộc trò chuyện hoặc nhóm. Chỉ nick đó mới nhắn được */
  const bound = computed(() =>
    platform.value === 'telegram'
      ? ['crm', 'chats'].includes(people.source.value)
      : people.source.value !== 'paste'
  );
  const live = computed(() => nicks.value.filter((n) => !n.offline).map((n) => n.id));
  const senders = computed<string[]>(() => {
    if (bound.value) return [...new Set(list.value.map((t) => t.account))];
    if (account.value !== MANY) return [account.value];
    const known = new Set(nicks.value.map((n) => n.id));
    return form.value.nicks?.filter((id) => known.has(id)) ?? live.value;
  });
  const offline = computed(() =>
    nicks.value.filter((n) => n.offline && senders.value.includes(n.id))
  );
  /** Người lạ: chia lượt cho an toàn, và bỏ được người đã từng trò chuyện */
  const strangers = computed(() => ['paste', 'group'].includes(people.source.value));
  const capped = computed(() => strangers.value || !modern.value);
  /** 0 = gửi hết danh sách, không chia lượt */
  const each = computed(() => (capped.value ? Math.floor(Number(form.value.perNick)) || 0 : 0));
  const tags = computed(() =>
    form.value.tags
      ? form.value.tags.filter((id) => crm.tagMap[id])
      : platform.value === 'telegram' && !bound.value && crm.tagMap.new
        ? ['new']
        : []
  );

  /** Nick bận nhất phải nhắn bao nhiêu người */
  const busiest = computed(() => {
    if (!bound.value) return Math.ceil(list.value.length / Math.max(1, senders.value.length));
    const n = new Map<string, number>();
    for (const t of list.value) n.set(t.account, (n.get(t.account) || 0) + 1);
    return Math.max(0, ...n.values());
  });
  /** Telegram gửi lần lượt từng người một dù có nhiều nick, các nền tảng khác thì các nick chạy song song */
  const seconds = computed(() => {
    const turns = platform.value === 'telegram' ? list.value.length : busiest.value;
    return (Math.max(0, turns - 1) * (Number(form.value.minSec) + Number(form.value.maxSec))) / 2;
  });
  const startAt = computed(() => (modern.value ? form.value.startAt : 0));
  const finishAt = computed(() => Math.max(now.value, startAt.value) + seconds.value * 1000);

  const tooLong = (v: BulkVariant): number => {
    if (platform.value !== 'telegram') return 0;
    const limit = getTelegramCharLimit(v.attachments.length > 0, premium.value);
    return sentLength(v.html) > limit ? limit : 0;
  };
  const problem = computed(() => {
    const f = form.value;
    const { minGap, maxGap, maxEach, maxPeople } = limits.value;
    if (!list.value.length) return 'Chưa chọn người nhận';
    if (list.value.length > maxPeople) return `Mỗi đợt tối đa ${maxPeople} người`;
    if (!senders.value.length) {
      return live.value.length ? 'Chọn ít nhất một nick để gửi' : 'Các nick đều đang tắt';
    }
    if (!f.variants.some((v) => isFilled(platform.value, v))) return 'Chưa soạn nội dung';
    const long = f.variants.findIndex((v) => tooLong(v));
    if (long >= 0) return `Mẫu ${long + 1} dài quá ${tooLong(f.variants[long])} chữ`;
    const [min, max] = [Number(f.minSec), Number(f.maxSec)];
    if (!(min >= minGap && max >= min && max <= maxGap)) {
      return `Nghỉ giữa hai người phải từ ${minGap} tới ${maxGap} giây`;
    }
    if (capped.value && !(each.value >= 1 && each.value <= maxEach)) {
      return `Mỗi nick gửi từ 1 tới ${maxEach} người`;
    }
    if (startAt.value && startAt.value <= now.value) return 'Giờ hẹn đã qua, chọn giờ khác';
    if (startAt.value > now.value + AHEAD) return 'Chỉ hẹn được trong 60 ngày tới';
    if (!startAt.value && offline.value.length === senders.value.length) {
      return senders.value.length > 1 ? 'Các nick gửi đều đang tắt' : 'Nick gửi đang tắt';
    }
    return '';
  });
  /** Điều nên biết trước khi gửi, không chặn */
  const hint = computed(() => {
    const n = list.value.length;
    if (!n) return '';
    const room = each.value * senders.value.length;
    const caps = platform.value !== 'telegram' || modern.value || account.value === MANY;
    if (room && caps && n > room) {
      return `Gửi đủ ${room} người thì tạm dừng, bấm Gửi tiếp để đi tiếp`;
    }
    const { dayMax } = limits.value;
    if (dayMax && busiest.value > dayMax) {
      return `Mỗi nick chỉ gửi ${dayMax} người trong 24 giờ, phần còn lại tự gửi vào hôm sau`;
    }
    if (offline.value.length) {
      const names = offline.value.map((x) => x.name);
      return `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` và ${names.length - 2} nick nữa` : ''} đang tắt, chưa gửi được`;
    }
    return '';
  });

  async function send(): Promise<{ id: string; n: number }> {
    const f = form.value;
    const filled = f.variants.filter((v) => isFilled(platform.value, v));
    const [minSec, maxSec] = [Number(f.minSec), Number(f.maxSec)];
    const at = startAt.value;
    const n = list.value.length;
    if (platform.value === 'telegram') {
      const many = senders.value.length > 1;
      const made = await bulkDm.createCampaign({
        name: f.name.trim() || undefined,
        mode: many ? 'multi' : 'single',
        ownerAccountId: many ? '__multi__' : senders.value[0],
        accountIds: senders.value,
        variants: filled.map(({ text: _t, files: _f, ...v }, i) => ({
          ...v,
          label: `Mẫu ${i + 1}`,
        })),
        variantStrategy: f.random ? 'random' : 'round_robin',
        delayMinSec: minSec,
        delayMaxSec: maxSec,
        maxPerAccount: each.value,
        capEach: true,
        simulateTyping: f.typing,
        skipExistingInbox: strangers.value && f.skipKnown,
        skipPreviouslySent: f.skipSent,
        skipDays: f.skipDays,
        skipBlacklist: f.skipBad,
        autoCrmTagIds: tags.value,
        recipients: list.value.map((t) => ({
          rawInput: t.username ? `@${t.username}` : t.to,
          username: t.username,
          customName: t.name || null,
          ...(bound.value ? { accountId: t.account, chatId: t.chatId } : {}),
        })),
        autoStart: true,
        ...(at ? { startAt: at } : {}),
      });
      return { id: made.id, n };
    }
    const { id, ignored } = await outreachApi.create({
      platform: platform.value,
      name: f.name.trim(),
      nicks: senders.value,
      recipients: list.value.map(({ to, name, account: by, until, ref: talk }) => ({
        to,
        name,
        account: by,
        until,
        ref: talk,
      })),
      variants: filled.map(({ text, files }) => ({ text, files })),
      order: f.random ? 'random' : 'round',
      minSec,
      maxSec,
      perNick: each.value,
      skipSent: f.skipSent,
      skipDays: f.skipDays,
      skipKnown: strangers.value && f.skipKnown,
      skipBad: f.skipBad,
      tags: tags.value,
      startAt: at,
    });
    return { id, n: n - ignored };
  }

  return {
    list,
    bound,
    live,
    senders,
    strangers,
    capped,
    each,
    tags,
    seconds,
    startAt,
    finishAt,
    problem,
    hint,
    send,
  };
}
export type BulkPlan = ReturnType<typeof useBulkPlan>;
