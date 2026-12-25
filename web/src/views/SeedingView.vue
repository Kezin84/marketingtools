<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  CheckCircle2,
  Clock,
  Crown,
  Heart,
  Link2,
  Loader2,
  MessageSquarePlus,
  Pause,
  Play,
  ShieldCheck,
  Shuffle,
  Square,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useSeedingStore } from '@/stores/seeding';
import { useToastStore } from '@/stores/toast';
import type {
  SeedingActionMode,
  SeedingCommentStrategy,
  SeedingReactionStrategy,
} from '@/types';

const accountsStore = useAccountsStore();
const seedingStore = useSeedingStore();
const toast = useToastStore();

const PRESET_EMOJIS = ['👍', '❤️', '🔥', '🎉', '👏', '😍', '🤩', '💯', '🙏', '⚡', '👌', '😂'];

const campaignName = ref('');
const linkUrl = ref('');
const inviteLink = ref('');
const selectedAccountIds = ref<string[]>([]);
const actionMode = ref<SeedingActionMode>('both');
const selectedEmojis = ref<string[]>(['👍', '❤️', '🔥']);
const reactionStrategy = ref<SeedingReactionStrategy>('random');
const commentsText = ref(
  '{Bài viết rất hữu ích!|Thông tin quá chi tiết luôn|Uy tín quá ạ}\n{Mình đang quan tâm, tư vấn giúp mình nhé|Cho mình xin thêm thông tin chi tiết với}\n{Đã trải nghiệm thấy cực ổn|Cảm ơn bạn đã chia sẻ!}'
);
const commentStrategy = ref<SeedingCommentStrategy>('unique_round_robin');
const autoJoin = ref(true);
const simulateTyping = ref(true);
const delayMinSec = ref(25);
const delayMaxSec = ref(60);
const shuffleAccounts = ref(true);
const submitting = ref(false);

const nowTick = ref(Date.now());
let tickTimer: number | null = null;

onMounted(() => {
  seedingStore.start();
  tickTimer = window.setInterval(() => {
    nowTick.value = Date.now();
  }, 1000);
});

onBeforeUnmount(() => {
  if (tickTimer) window.clearInterval(tickTimer);
});

const parsedLinkPreview = computed(() => {
  const raw = linkUrl.value.trim();
  if (!raw) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 't.me' && host !== 'telegram.me' && host !== 'telegram.dog') {
      return { valid: false, isPrivate: false, isLatestFallback: false, label: 'Link không thuộc t.me / telegram.me' };
    }
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length === 1 && parts[0].startsWith('+') && parts[0].length > 2) {
      return {
        valid: true,
        isPrivate: false,
        isLatestFallback: true,
        label: 'Nhóm/Kênh riêng (Link mời) · Tự tương tác bài mới nhất',
      };
    }
    if (parts.length >= 2 && parts[0].toLowerCase() === 'joinchat' && parts[1].length > 2) {
      return {
        valid: true,
        isPrivate: false,
        isLatestFallback: true,
        label: 'Nhóm/Kênh riêng (Link mời) · Tự tương tác bài mới nhất',
      };
    }
    if (parts[0] === 'c' && parts.length >= 3 && /^\d+$/.test(parts[1])) {
      if (parts.length >= 4 && /^\d+$/.test(parts[2]) && /^\d+$/.test(parts[3])) {
        return {
          valid: true,
          isPrivate: true,
          isLatestFallback: false,
          label: `Nhóm riêng -100${parts[1]} · Topic #${parts[2]} · Bài #${parts[3]}`,
        };
      }
      if (/^\d+$/.test(parts[2])) {
        return {
          valid: true,
          isPrivate: true,
          isLatestFallback: false,
          label: `Nhóm/Kênh riêng -100${parts[1]} · Bài #${parts[2]}`,
        };
      }
    }
    if (parts.length === 1 && /^[a-zA-Z0-9_]{3,}$/.test(parts[0].replace(/^@/, ''))) {
      const uname = parts[0].replace(/^@/, '');
      return {
        valid: true,
        isPrivate: false,
        isLatestFallback: true,
        label: `@${uname} · Tự tương tác bài mới nhất`,
      };
    }
    if (parts.length >= 3 && parts[1] === 's' && /^\d+$/.test(parts[2])) {
      return { valid: true, isPrivate: false, isLatestFallback: false, label: `Story @${parts[0]} #${parts[2]}` };
    }
    if (parts.length >= 3 && /^\d+$/.test(parts[1]) && /^\d+$/.test(parts[2])) {
      return {
        valid: true,
        isPrivate: false,
        isLatestFallback: false,
        label: `@${parts[0]} · Topic #${parts[1]} · Bài #${parts[2]}`,
      };
    }
    if (parts.length >= 2 && /^\d+$/.test(parts[1])) {
      return { valid: true, isPrivate: false, isLatestFallback: false, label: `@${parts[0]} · Bài #${parts[1]}` };
    }
    return {
      valid: false,
      isPrivate: false,
      isLatestFallback: false,
      label: 'Link Telegram chưa hợp lệ (VD: https://t.me/kenh/123 hoặc https://t.me/kenh)',
    };
  } catch {
    return { valid: false, isPrivate: false, isLatestFallback: false, label: 'Định dạng URL chưa hợp lệ' };
  }
});

const commentLines = computed(() =>
  commentsText.value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
);

function toggleAccount(accountId: string) {
  if (selectedAccountIds.value.includes(accountId)) {
    selectedAccountIds.value = selectedAccountIds.value.filter((id) => id !== accountId);
  } else {
    selectedAccountIds.value = [...selectedAccountIds.value, accountId];
  }
}

function selectAllOnline() {
  selectedAccountIds.value = accountsStore.onlineAccounts.map((a) => a.id);
}

function toggleEmoji(em: string) {
  if (selectedEmojis.value.includes(em)) {
    if (selectedEmojis.value.length > 1) {
      selectedEmojis.value = selectedEmojis.value.filter((e) => e !== em);
    }
  } else {
    selectedEmojis.value = [...selectedEmojis.value, em];
  }
}

async function handleLaunchSeeding() {
  if (!parsedLinkPreview.value?.valid) {
    toast.error('Hãy nhập link bài viết hoặc Story Telegram hợp lệ.');
    return;
  }
  if (selectedAccountIds.value.length === 0) {
    toast.error('Hãy chọn ít nhất 1 tài khoản tham gia tương tác.');
    return;
  }
  if ((actionMode.value === 'comment' || actionMode.value === 'both') && commentLines.value.length === 0) {
    toast.error('Hãy nhập ít nhất 1 câu bình luận (hoặc Spintax).');
    return;
  }

  submitting.value = true;
  try {
    await seedingStore.createCampaign({
      name: campaignName.value.trim() || undefined,
      linkUrl: linkUrl.value.trim(),
      inviteLink: parsedLinkPreview.value?.isPrivate ? inviteLink.value.trim() || undefined : undefined,
      accountIds: selectedAccountIds.value,
      actionMode: actionMode.value,
      reactionEmojis: selectedEmojis.value,
      reactionStrategy: reactionStrategy.value,
      comments: commentLines.value,
      commentStrategy: commentStrategy.value,
      autoJoin: autoJoin.value,
      simulateTyping: simulateTyping.value,
      delayMinSec: Math.max(5, Number(delayMinSec.value) || 25),
      delayMaxSec: Math.max(Number(delayMinSec.value) || 25, Number(delayMaxSec.value) || 60),
      shuffleAccounts: shuffleAccounts.value,
      autoStart: true,
    });
    toast.success(`Đã khởi chạy Seeding giãn cách cho ${selectedAccountIds.value.length} tài khoản!`);
    campaignName.value = '';
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    submitting.value = false;
  }
}

function formatCountdown(targetTs?: number | null): string {
  if (!targetTs) return '';
  const diff = Math.max(0, Math.ceil((targetTs - nowTick.value) / 1000));
  if (diff <= 0) return 'Sắp chạy...';
  const m = Math.floor(diff / 60);
  const s = diff % 60;
  return m > 0 ? `${m}p ${s}s` : `${s}s`;
}
</script>

<template>
  <div class="flex h-full flex-col overflow-hidden bg-slate-950 text-slate-100">
    <!-- Header -->
    <header class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 bg-slate-900/90 px-4 py-3 sm:px-6">
      <div>
        <div class="flex items-center gap-2">
          <Heart class="h-5 w-5 text-rose-400" />
          <h2 class="text-base font-bold text-white">Tương tác Link Telegram (Seeding)</h2>
          <span
            v-if="seedingStore.runningCount > 0"
            class="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-300 ring-1 ring-emerald-500/40"
          >
            {{ seedingStore.runningCount }} đang chạy
          </span>
        </div>
        <p class="mt-0.5 text-xs text-slate-400">
          Dán link bài viết Channel / Group / Forum / Story → chọn dàn acc tự thả cảm xúc hoặc bình luận có giãn cách an toàn.
        </p>
      </div>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
      <div class="mx-auto grid max-w-7xl grid-cols-1 gap-5 xl:grid-cols-12">
        <!-- Left: Setup Form -->
        <div class="space-y-4 xl:col-span-7">
          <!-- Step 1: Link -->
          <section class="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-3">
            <div class="flex items-center gap-2">
              <Link2 class="h-4 w-4 text-sky-400" />
              <h3 class="text-sm font-bold text-white">1. Dán Link bài viết / Story Telegram</h3>
            </div>

            <div class="space-y-2">
              <input
                v-model="linkUrl"
                type="url"
                placeholder="https://t.me/ten_kenh/1234  hoặc  https://t.me/c/123456789/456  hoặc  https://t.me/user/s/12"
                class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-xs text-white outline-none focus:border-sky-500"
              />
              <div
                v-if="parsedLinkPreview"
                class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                :class="
                  parsedLinkPreview.valid
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-rose-500/15 text-rose-300'
                "
              >
                <CheckCircle2 v-if="parsedLinkPreview.valid" class="h-3.5 w-3.5" />
                <XCircle v-else class="h-3.5 w-3.5" />
                <span>{{ parsedLinkPreview.label }}</span>
              </div>

              <div
                v-if="parsedLinkPreview?.valid && parsedLinkPreview.isLatestFallback"
                class="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] leading-relaxed text-sky-200"
              >
                Bạn đang dán link nhóm/kênh (chưa kèm ID bài) → Tool sẽ tự động tương tác vào <b>bài viết mới nhất</b> và khoá đúng bài đó cho tất cả acc. Nếu muốn chỉ định 1 bài cũ hơn, chuột phải vào bài viết trên Telegram → <b>Copy Message Link</b> (VD: <code class="text-sky-300">t.me/spamgroup12321/2</code>).
              </div>

              <div
                v-if="parsedLinkPreview?.valid && parsedLinkPreview.isPrivate"
                class="space-y-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-[11px] text-amber-200"
              >
                <p class="leading-relaxed">
                  <b>Nhóm/Kênh riêng tư (t.me/c/...):</b> Chỉ những tài khoản <b>đã ở trong nhóm</b> mới truy cập được link này. Nếu có acc chưa vào nhóm, hãy dán thêm <b>Link mời (t.me/+...)</b> bên dưới để tool tự động tham gia trước khi tương tác.
                </p>
                <input
                  v-model="inviteLink"
                  type="url"
                  placeholder="Link mời nhóm riêng tư (tuỳ chọn, VD: https://t.me/+AbCdEfGhIjK)"
                  class="w-full rounded-xl border border-amber-500/35 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
                />
              </div>

              <input
                v-model="campaignName"
                type="text"
                placeholder="Tên đợt seeding (tuỳ chọn, VD: Đẩy bài ghim sáng nay)"
                class="w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-white outline-none focus:border-sky-500"
              />
            </div>
          </section>

          <!-- Step 2: Accounts -->
          <section class="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <Users class="h-4 w-4 text-sky-400" />
                <h3 class="text-sm font-bold text-white">
                  2. Chọn các tài khoản tham gia ({{ selectedAccountIds.length }}/{{ accountsStore.orderedAccounts.length }})
                </h3>
              </div>
              <div class="flex gap-1.5 text-[11px]">
                <button
                  type="button"
                  class="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 font-semibold text-slate-200 hover:border-sky-500/60"
                  @click="selectAllOnline"
                >
                  Chọn tất cả Online ({{ accountsStore.onlineAccounts.length }})
                </button>
                <button
                  v-if="selectedAccountIds.length > 0"
                  type="button"
                  class="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-400 hover:text-white"
                  @click="selectedAccountIds = []"
                >
                  Bỏ chọn
                </button>
              </div>
            </div>

            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                v-for="acc in accountsStore.orderedAccounts"
                :key="acc.id"
                type="button"
                class="flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition"
                :class="
                  selectedAccountIds.includes(acc.id)
                    ? 'border-sky-500 bg-sky-500/12'
                    : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                "
                @click="toggleAccount(acc.id)"
              >
                <TelegramAvatar
                  :account-id="acc.id"
                  entity-id="me"
                  :has-photo="acc.hasPhoto"
                  :name="acc.nick"
                  :fallback-color="acc.color"
                  size="sm"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate text-xs font-bold text-white">{{ acc.nick }}</span>
                    <span
                      v-if="acc.isPremium"
                      class="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300"
                    >
                      <Crown class="h-2.5 w-2.5" /> Premium
                    </span>
                    <span v-else class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                      Thường
                    </span>
                  </div>
                  <p class="mt-0.5 text-[11px]" :class="acc.status === 'online' ? 'text-emerald-400' : 'text-slate-500'">
                    {{ acc.status === 'online' ? 'Đang Online' : 'Offline' }}
                  </p>
                </div>
                <span
                  class="flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px]"
                  :class="
                    selectedAccountIds.includes(acc.id)
                      ? 'border-sky-400 bg-sky-500 text-white'
                      : 'border-slate-600'
                  "
                >
                  <CheckCircle2 v-if="selectedAccountIds.includes(acc.id)" class="h-3 w-3" />
                </span>
              </button>
            </div>
          </section>

          <!-- Step 3: Action (Reaction & Comment) -->
          <section class="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <MessageSquarePlus class="h-4 w-4 text-rose-400" />
                <h3 class="text-sm font-bold text-white">3. Hành động tương tác</h3>
              </div>
              <div class="flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-xs">
                <button
                  type="button"
                  class="rounded-lg px-3 py-1 font-semibold transition"
                  :class="actionMode === 'react' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'"
                  @click="actionMode = 'react'"
                >
                  Chỉ thả cảm xúc
                </button>
                <button
                  type="button"
                  class="rounded-lg px-3 py-1 font-semibold transition"
                  :class="actionMode === 'comment' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'"
                  @click="actionMode = 'comment'"
                >
                  Chỉ bình luận
                </button>
                <button
                  type="button"
                  class="rounded-lg px-3 py-1 font-semibold transition"
                  :class="actionMode === 'both' ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-white'"
                  @click="actionMode = 'both'"
                >
                  Cả React + Cmt
                </button>
              </div>
            </div>

            <!-- Reaction Selector -->
            <div v-if="actionMode === 'react' || actionMode === 'both'" class="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-semibold text-slate-300">Chọn các biểu cảm muốn thả:</span>
                <select
                  v-model="reactionStrategy"
                  class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200"
                >
                  <option value="random">Random xoay giữa các acc</option>
                  <option value="round_robin">Lần lượt từng icon</option>
                  <option value="fixed">Cố định 1 icon đầu tiên</option>
                </select>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <button
                  v-for="em in PRESET_EMOJIS"
                  :key="em"
                  type="button"
                  class="flex h-9 w-9 items-center justify-center rounded-xl border text-base transition"
                  :class="
                    selectedEmojis.includes(em)
                      ? 'border-rose-400 bg-rose-500/20 scale-105'
                      : 'border-slate-800 bg-slate-900 hover:border-slate-600'
                  "
                  @click="toggleEmoji(em)"
                >
                  {{ em }}
                </button>
              </div>
            </div>

            <!-- Comment List -->
            <div v-if="actionMode === 'comment' || actionMode === 'both'" class="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-semibold text-slate-300">
                  Danh sách bình luận (mỗi dòng 1 câu · hỗ trợ Spintax <code class="text-sky-300">{A|B}</code>) — {{ commentLines.length }} câu
                </span>
                <select
                  v-model="commentStrategy"
                  class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200"
                >
                  <option value="unique_round_robin">Xoay vòng mỗi acc 1 câu khác nhau</option>
                  <option value="random">Chọn ngẫu nhiên</option>
                </select>
              </div>
              <textarea
                data-spin="many"
                data-spin-html
                data-spin-line
                v-model="commentsText"
                rows="5"
                placeholder="Mỗi dòng là 1 câu bình luận riêng..."
                class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white outline-none focus:border-sky-500"
              />
              <p class="text-[11px] text-slate-400">
                Với bài viết Channel có nhóm thảo luận, Worker sẽ tự tìm nhóm bình luận gắn kèm để gửi comment đúng chỗ như người thật.
              </p>
            </div>
          </section>

          <!-- Step 4: Anti-Ban Delay Controls -->
          <section class="rounded-2xl border border-emerald-500/30 bg-emerald-950/15 p-4 space-y-3">
            <div class="flex items-center gap-2 text-emerald-300">
              <ShieldCheck class="h-4 w-4" />
              <h3 class="text-xs font-bold uppercase tracking-wide">
                4. Giãn cách giữa các tài khoản &amp; Giả lập hành vi thật (Chống ban)
              </h3>
            </div>

            <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div>
                <label class="mb-1 block text-[11px] font-semibold text-slate-300">
                  Nghỉ tối thiểu (giây)
                </label>
                <input
                  v-model.number="delayMinSec"
                  type="number"
                  min="5"
                  max="3600"
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-bold text-white outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label class="mb-1 block text-[11px] font-semibold text-slate-300">
                  Nghỉ tối đa (giây)
                </label>
                <input
                  v-model.number="delayMaxSec"
                  type="number"
                  min="5"
                  max="3600"
                  class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-bold text-white outline-none focus:border-emerald-500"
                />
              </div>
              <label class="col-span-2 flex cursor-pointer items-center gap-2 self-end pb-2 text-xs text-slate-200 sm:col-span-1">
                <input v-model="shuffleAccounts" type="checkbox" class="rounded border-slate-600" />
                <Shuffle class="h-3.5 w-3.5 text-sky-400" />
                <span>Xáo trộn thứ tự acc</span>
              </label>
            </div>

            <div class="flex flex-wrap gap-4 text-xs text-slate-300">
              <label class="flex cursor-pointer items-center gap-2">
                <input v-model="autoJoin" type="checkbox" class="rounded border-slate-600" />
                <UserPlus class="h-3.5 w-3.5 text-sky-400" />
                <span>Tự vào nhóm/kênh nếu acc chưa tham gia (công khai hoặc qua Link mời)</span>
              </label>
              <label class="flex cursor-pointer items-center gap-2">
                <input v-model="simulateTyping" type="checkbox" class="rounded border-slate-600" />
                <span>Giả lập đang gõ (2–5s) trước khi bình luận</span>
              </label>
            </div>

            <button
              type="button"
              :disabled="submitting || !parsedLinkPreview?.valid || selectedAccountIds.length === 0"
              class="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-rose-500 to-sky-500 px-4 py-2.5 text-xs font-bold text-white shadow-lg transition hover:brightness-110 disabled:opacity-45"
              @click="handleLaunchSeeding"
            >
              <Loader2 v-if="submitting" class="h-4 w-4 animate-spin" />
              <Play v-else class="h-4 w-4" />
              <span>
                Bắt đầu chạy tương tác ({{ selectedAccountIds.length }} acc · nghỉ {{ delayMinSec }}–{{ delayMaxSec }}s/acc)
              </span>
            </button>
          </section>
        </div>

        <!-- Right: Campaigns & Live Progress -->
        <div class="space-y-3 xl:col-span-5">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-bold text-white">Tiến độ &amp; Lịch sử Seeding</h3>
            <button
              v-if="seedingStore.campaigns.length > 0"
              type="button"
              class="text-xs font-semibold text-slate-400 hover:text-rose-400"
              @click="seedingStore.clearHistory(true)"
            >
              Dọn đợt đã xong
            </button>
          </div>

          <div
            v-if="seedingStore.campaigns.length === 0"
            class="rounded-2xl border border-slate-800 bg-slate-900/50 p-8 text-center text-xs text-slate-500"
          >
            Chưa có đợt tương tác nào. Dán link Telegram &amp; chọn acc ở bên trái để chạy ngay.
          </div>

          <div
            v-for="camp in seedingStore.campaigns"
            :key="camp.id"
            class="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 space-y-3"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="truncate text-xs font-bold text-white">{{ camp.name }}</span>
                  <span
                    class="rounded-full px-2 py-0.5 text-[10px] font-bold"
                    :class="
                      camp.status === 'running'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : camp.status === 'paused'
                          ? 'bg-amber-500/20 text-amber-300'
                          : camp.status === 'completed'
                            ? 'bg-sky-500/20 text-sky-300'
                            : 'bg-slate-800 text-slate-400'
                    "
                  >
                    {{
                      camp.status === 'running'
                        ? 'Đang chạy'
                        : camp.status === 'paused'
                          ? 'Tạm dừng'
                          : camp.status === 'completed'
                            ? 'Hoàn tất'
                            : 'Đã hủy'
                    }}
                  </span>
                </div>
                <p class="mt-0.5 truncate text-[11px] text-sky-300">{{ camp.linkUrl }}</p>
                <p class="text-[11px] text-slate-400">
                  Giãn cách {{ camp.delayMinSec }}–{{ camp.delayMaxSec }}s ·
                  {{ camp.items.filter((i) => i.status === 'done').length }}/{{ camp.items.length }} hoàn thành
                </p>
              </div>

              <div class="flex items-center gap-1">
                <button
                  v-if="camp.status === 'running'"
                  type="button"
                  class="rounded-lg border border-amber-500/40 bg-amber-500/15 p-1.5 text-amber-300"
                  title="Tạm dừng"
                  @click="seedingStore.controlCampaign(camp.id, 'pause')"
                >
                  <Pause class="h-3.5 w-3.5" />
                </button>
                <button
                  v-if="camp.status === 'paused'"
                  type="button"
                  class="rounded-lg border border-emerald-500/40 bg-emerald-500/15 p-1.5 text-emerald-300"
                  title="Tiếp tục"
                  @click="seedingStore.controlCampaign(camp.id, 'resume')"
                >
                  <Play class="h-3.5 w-3.5" />
                </button>
                <button
                  v-if="camp.status === 'running' || camp.status === 'paused'"
                  type="button"
                  class="rounded-lg border border-rose-500/40 bg-rose-500/15 p-1.5 text-rose-300"
                  title="Hủy"
                  @click="seedingStore.controlCampaign(camp.id, 'stop')"
                >
                  <Square class="h-3.5 w-3.5" />
                </button>
                <button
                  v-else
                  type="button"
                  class="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-rose-400"
                  title="Xóa bản ghi"
                  @click="seedingStore.controlCampaign(camp.id, 'delete')"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div
              v-if="camp.waitingUntil && camp.status === 'running'"
              class="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200"
            >
              <Clock class="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span class="flex-1">{{ camp.waitingReason }}</span>
              <span class="font-mono font-bold text-amber-300">{{ formatCountdown(camp.waitingUntil) }}</span>
            </div>
            <div v-else-if="camp.lastEventText" class="text-[11px] text-slate-300">
              {{ camp.lastEventText }}
            </div>

            <div class="max-h-60 space-y-1.5 overflow-y-auto pr-1">
              <div
                v-for="item in camp.items"
                :key="item.accountId"
                class="flex items-start justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 px-2.5 py-2 text-xs"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="h-2 w-2 rounded-full" :style="{ backgroundColor: item.accountColor }" />
                    <span class="truncate font-semibold text-slate-100">{{ item.accountNick }}</span>
                    <span v-if="item.reactedEmoji" class="text-sm">{{ item.reactedEmoji }}</span>
                    <span v-if="item.joinedChat" class="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                      Đã join
                    </span>
                  </div>
                  <p v-if="item.commentText" class="mt-0.5 text-[11px] text-emerald-300">
                    Cmt: "{{ item.commentText }}"
                  </p>
                  <p v-if="item.error" class="mt-0.5 text-[11px] text-rose-400">{{ item.error }}</p>
                </div>
                <span class="shrink-0 pt-0.5">
                  <Loader2 v-if="item.status === 'running'" class="h-4 w-4 animate-spin text-sky-400" />
                  <CheckCircle2 v-else-if="item.status === 'done'" class="h-4 w-4 text-emerald-400" />
                  <XCircle v-else-if="item.status === 'failed'" class="h-4 w-4 text-rose-400" />
                  <Clock v-else class="h-4 w-4 text-slate-500" />
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
