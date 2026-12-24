<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Check, Copy, ExternalLink, Minus } from 'lucide-vue-next';
import AccountAvatar from '@/components/facebook/AccountAvatar.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useGroupShareStore } from '@/stores/groupShare';
import { useToastStore } from '@/stores/toast';
import type { AccountOption } from '@/utils/facebookRail';

/** Đi lần lượt từng nhóm: chép nội dung, mở nhóm, xác nhận đã đăng, nghỉ rồi tới nhóm sau. */
const props = defineProps<{ identities: AccountOption[] }>();
const emit = defineEmits<{ close: [] }>();

const store = useGroupShareStore();
const toast = useToastStore();
const confirm = useConfirmStore();

const now = ref(Date.now());
let clock = 0;
onMounted(() => (clock = window.setInterval(() => (now.value = Date.now()), 1000)));
onBeforeUnmount(() => window.clearInterval(clock));

const items = computed(() => store.run?.items || []);
const handled = computed(() => items.value.filter((i) => i.state !== 'todo').length);
const doneCount = computed(() => items.value.filter((i) => i.state === 'done').length);
const groupOf = (id: string) => store.groups.find((g) => g.id === id);
const postOf = (id: string) => store.run?.posts.find((p) => p.id === id);
const nameOf = (id: string): string => groupOf(id)?.name || 'Nhóm đã xóa khỏi danh sách';
const group = computed(() => (store.current ? groupOf(store.current.groupId) : undefined));
const identity = computed<AccountOption>(() => {
  const name = store.current?.identity || 'Nick đang mở';
  return props.identities.find((o) => o.value === name) || { value: name, kind: 'other', id: '', name };
});
const post = computed(() => (store.current ? postOf(store.current.postId) : undefined));
const pasteText = computed(() => [store.current?.caption, post.value?.permalink].filter(Boolean).join('\n\n'));
/** Tên acc không kèm chữ Trang hay Nick ở đầu */
const accName = (name: string): string => props.identities.find((o) => o.value === name)?.name || name;

const waitLeft = computed(() => Math.max(0, (store.run?.waitUntil || 0) - now.value));
const waitText = computed(() => {
  const s = Math.ceil(waitLeft.value / 1000);
  const mmss = [Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mmss}` : mmss;
});
watch(
  () => waitLeft.value > 0,
  (waiting) => {
    if (!waiting && store.current && store.run?.waitUntil) toast.info('Hết giờ nghỉ, đăng nhóm tiếp theo được rồi');
  }
);
function skipWait(): void {
  if (store.run) store.run.waitUntil = 0;
}

/** Đã mở nhóm rồi thì nút nổi bật chuyển sang "Đã đăng" */
const opened = ref(false);
watch(
  () => store.current,
  () => (opened.value = false)
);
function copyText(): void {
  navigator.clipboard
    .writeText(pasteText.value)
    .then(() => toast.success('Đã chép lời dẫn và link, dán vào ô viết bài của nhóm'))
    .catch(() => toast.error('Không chép được, hãy bôi đen rồi chép tay'));
}
async function finish(state: 'done' | 'skipped'): Promise<void> {
  try {
    const saving = store.finish(state);
    // Đồng hồ chạy theo giây, cập nhật ngay để không hụt mất một nhịp
    now.value = Date.now();
    await saving;
  } catch (err) {
    toast.error(`Chưa lưu được lịch sử share: ${(err as Error).message}`);
  }
}
async function abort(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Dừng share?',
    message: 'Các lượt chưa đăng sẽ bị bỏ khỏi lượt này. Nhóm đã đăng vẫn được ghi lại.',
    confirmText: 'Dừng lại',
    cancelText: 'Share tiếp',
    variant: 'warning',
  });
  if (ok) store.run = null;
}

const card = 'rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:p-5';
const btn =
  'inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition';
const primary = `${btn} bg-blue-600 text-white hover:bg-blue-500`;
const ghost = `${btn} border border-slate-700 text-slate-200 hover:bg-slate-800`;
const link = 'min-h-11 rounded-lg px-3 text-xs font-semibold text-slate-400 transition hover:text-white';
</script>

<template>
  <div class="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
    <section :class="card">
      <div class="flex items-center justify-between gap-3 text-xs text-slate-400">
        <span>{{ store.current ? `Lượt ${handled + 1} trên ${items.length}` : 'Đã đi hết các lượt' }}</span>
        <span>Đã đăng {{ doneCount }}</span>
      </div>
      <div
        class="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800"
        role="progressbar"
        aria-label="Tiến độ share"
        :aria-valuenow="handled"
        aria-valuemin="0"
        :aria-valuemax="items.length"
      >
        <div class="h-full rounded-full bg-blue-500 transition-[width]" :style="{ width: `${(handled / items.length) * 100}%` }" />
      </div>

      <template v-if="store.current">
        <h2 class="mt-5 text-xl font-bold break-words text-white">{{ nameOf(store.current.groupId) }}</h2>
        <div class="mt-3 flex items-center gap-2.5">
          <AccountAvatar :option="identity" />
          <div class="min-w-0">
            <p class="truncate text-sm font-semibold text-white">Đăng bằng {{ identity.name }}</p>
            <p class="text-xs text-slate-400">Trên Facebook nhớ chuyển sang đúng acc này trước</p>
          </div>
        </div>
        <p
          v-if="group?.rules"
          class="mt-3 rounded-xl bg-amber-500/10 px-3 py-2 text-xs break-words whitespace-pre-wrap text-amber-100"
        >
          <b>Nội quy:</b> {{ group.rules }}
        </p>

        <div class="mt-4 rounded-xl bg-slate-950/70 p-3">
          <div class="flex items-center justify-between gap-2">
            <p class="min-w-0 truncate text-xs text-slate-400">Bài của {{ post?.owner }}{{ post?.message ? `: ${post.message}` : '' }}</p>
            <button
              type="button"
              class="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-sky-400 hover:bg-slate-800"
              @click="copyText"
            >
              <Copy class="h-3.5 w-3.5" />Chép
            </button>
          </div>
          <p class="mt-1 max-h-48 overflow-y-auto break-words whitespace-pre-wrap text-slate-100 select-all">{{ pasteText }}</p>
        </div>

        <div v-if="waitLeft" class="mt-5 text-center">
          <p class="text-xs text-slate-400">Nghỉ trước khi đăng nhóm này</p>
          <p class="mt-1 text-4xl font-bold text-white tabular-nums" role="timer">{{ waitText }}</p>
          <button type="button" :class="[link, 'mt-1 !text-sky-400']" @click="skipWait">Đăng luôn, không chờ</button>
        </div>
        <div v-else class="mt-5 grid gap-2 sm:grid-cols-2">
          <a
            v-if="group"
            :href="group.url"
            target="_blank"
            rel="noopener noreferrer"
            :class="opened ? ghost : primary"
            @click="
              copyText();
              opened = true;
            "
          >
            <ExternalLink class="h-4 w-4" />{{ opened ? 'Mở lại nhóm' : 'Chép và mở nhóm' }}
          </a>
          <button
            type="button"
            :class="opened ? `${btn} bg-emerald-700 text-white hover:bg-emerald-600` : ghost"
            @click="finish('done')"
          >
            <Check class="h-4 w-4" />Đã đăng, tiếp
          </button>
        </div>

        <div class="mt-3 flex justify-between border-t border-slate-800 pt-2">
          <button type="button" :class="link" @click="finish('skipped')">Bỏ qua lượt này</button>
          <button type="button" :class="[link, 'hover:!text-rose-300']" @click="abort">Dừng share</button>
        </div>
      </template>

      <div v-else class="py-6 text-center">
        <span class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-300">
          <Check class="h-6 w-6" />
        </span>
        <h2 class="mt-3 text-lg font-bold text-white">Đã đăng {{ doneCount }}/{{ items.length }} lượt</h2>
        <button type="button" :class="[primary, 'mt-4 max-w-xs']" @click="emit('close')">Xong</button>
      </div>
    </section>

    <section :class="card">
      <h2 class="font-semibold text-white">Thứ tự đăng</h2>
      <ol class="mt-3 max-h-[70dvh] space-y-1 overflow-y-auto">
        <li
          v-for="(i, n) in items"
          :key="n"
          class="flex min-h-12 items-center gap-3 rounded-lg px-2"
          :class="i === store.current ? 'bg-blue-500/15' : ''"
          :aria-current="i === store.current ? 'step' : undefined"
        >
          <span
            class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
            :class="{
              'bg-emerald-500/20 text-emerald-300': i.state === 'done',
              'bg-slate-800 text-slate-400': i.state === 'skipped',
              'border-2 border-blue-400': i === store.current,
              'border-2 border-slate-700': i.state === 'todo' && i !== store.current,
            }"
          >
            <Check v-if="i.state === 'done'" class="h-3 w-3" />
            <Minus v-else-if="i.state === 'skipped'" class="h-3 w-3" />
          </span>
          <span class="min-w-0 flex-1 py-1">
            <span class="block truncate" :class="i === store.current ? 'font-semibold text-white' : 'text-slate-300'">{{
              nameOf(i.groupId)
            }}</span>
            <span class="block truncate text-xs text-slate-400">
              {{ accName(i.identity) }}{{ store.run && store.run.posts.length > 1 ? `, bài: ${postOf(i.postId)?.message || 'không có chữ'}` : '' }}
            </span>
          </span>
          <span class="shrink-0 text-xs text-slate-400">{{
            i.state === 'done' ? 'Đã đăng' : i.state === 'skipped' ? 'Bỏ qua' : ''
          }}</span>
        </li>
      </ol>
    </section>
  </div>
</template>
