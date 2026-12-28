<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Check, Copy, ExternalLink, SkipForward, Square } from 'lucide-vue-next';
import AccountAvatar from '@/components/facebook/AccountAvatar.vue';
import PageHead from '@/components/page/PageHead.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useGroupShareStore } from '@/stores/groupShare';
import { useGroupShareDraftStore } from '@/stores/groupShareDraft';
import { useToastStore } from '@/stores/toast';

/** Đi lần lượt từng nhóm: chép nội dung, mở nhóm, xác nhận đã đăng, nghỉ rồi tới nhóm sau. */
const emit = defineEmits<{ close: []; back: [] }>();
const store = useGroupShareStore();
const draft = useGroupShareDraftStore();
const toast = useToastStore();
const confirm = useConfirmStore();

const now = ref(Date.now());
let clock = 0;
onMounted(() => (clock = window.setInterval(() => (now.value = Date.now()), 1000)));
onBeforeUnmount(() => window.clearInterval(clock));

const items = computed(() => store.run?.items || []);
const handled = computed(() => items.value.filter((i) => i.state !== 'todo').length);
const doneCount = computed(() => items.value.filter((i) => i.state === 'done').length);
const group = computed(() => store.groups.find((g) => g.id === store.current?.groupId));
const identity = computed(() => draft.optionOf(store.current?.identity || 'Nick đang mở'));
const post = computed(() => store.run?.posts.find((p) => p.id === store.current?.postId));
const pasteText = computed(() =>
  [store.current?.caption, post.value?.permalink].filter(Boolean).join('\n\n')
);
const title = computed(() =>
  store.current ? group.value?.name || 'Nhóm đã xoá khỏi danh sách' : 'Đã đi hết các lượt'
);

const waitLeft = computed(() => Math.max(0, (store.run?.waitUntil || 0) - now.value));
const waitText = computed(() => {
  const s = Math.ceil(waitLeft.value / 1000);
  const mmss = [Math.floor((s % 3600) / 60), s % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mmss}` : mmss;
});
watch(
  () => waitLeft.value > 0,
  (waiting) => {
    if (!waiting && store.current && store.run?.waitUntil)
      toast.info('Hết giờ nghỉ, đăng nhóm tiếp theo được rồi');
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
    message: 'Các lượt chưa đăng sẽ bị bỏ khỏi lần này. Nhóm đã đăng vẫn được ghi lại.',
    confirmText: 'Dừng lại',
    cancelText: 'Share tiếp',
    variant: 'warning',
  });
  if (ok) store.run = null;
}
</script>

<template>
  <PageHead
    back
    :title="title"
    :sub="
      store.current
        ? `Lượt ${handled + 1} trên ${items.length}, đã đăng ${doneCount}`
        : `Đã đăng ${doneCount}/${items.length} lượt`
    "
    @back="emit('back')"
  >
    <button v-if="store.current" type="button" class="chip" @click="abort">
      <Square class="h-3.5 w-3.5" /> Dừng
    </button>
  </PageHead>
  <div
    class="h-1 shrink-0 bg-black/30"
    role="progressbar"
    aria-label="Tiến độ share"
    :aria-valuenow="handled"
    aria-valuemin="0"
    :aria-valuemax="items.length"
  >
    <div
      class="h-full bg-(--chat-tick) transition-[width]"
      :style="{ width: `${(handled / Math.max(1, items.length)) * 100}%` }"
    />
  </div>

  <div class="tg-chat-bg min-h-0 flex-1 overflow-y-auto p-3 text-sm lg:p-5">
    <div class="mx-auto flex min-h-full max-w-[560px] flex-col justify-center gap-3">
      <template v-if="store.current">
        <section v-if="waitLeft" class="pcard py-6 text-center">
          <p class="text-[#93a3b4]">Nghỉ trước khi đăng nhóm này</p>
          <p class="mt-1 text-5xl font-bold text-white tabular-nums" role="timer">{{ waitText }}</p>
          <button type="button" class="chip mt-3" @click="skipWait">Đăng luôn, không chờ</button>
        </section>
        <section class="pcard space-y-3">
          <div class="flex items-center gap-3">
            <AccountAvatar :option="identity" />
            <div class="min-w-0">
              <p class="truncate font-semibold text-white">Đăng bằng {{ identity.name }}</p>
              <p class="text-[13px] text-[#93a3b4]">Trên Facebook nhớ chuyển sang đúng acc này</p>
            </div>
          </div>
          <p
            v-if="group?.rules"
            class="rounded-xl bg-[#8a5d10]/30 px-3 py-2.5 text-[13px] break-words whitespace-pre-wrap text-[#ffd685]"
          >
            <b>Nội quy:</b> {{ group.rules }}
          </p>
          <div class="rounded-xl bg-[#0e1621] p-3">
            <div class="flex items-center justify-between gap-2">
              <p class="min-w-0 truncate text-[13px] text-[#93a3b4]">
                Bài của {{ post?.owner }}{{ post?.message ? `: ${post.message}` : '' }}
              </p>
              <button type="button" class="chip" @click="copyText">
                <Copy class="h-3.5 w-3.5" /> Chép
              </button>
            </div>
            <p
              class="mt-1.5 max-h-56 overflow-y-auto break-words whitespace-pre-wrap text-slate-100 select-all"
            >
              {{ pasteText }}
            </p>
          </div>
        </section>
      </template>
      <section v-else class="pcard py-8 text-center">
        <span
          class="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#1f7a45] text-white"
          ><Check class="h-7 w-7"
        /></span>
        <p class="mt-3 text-lg font-bold text-white">
          Đã đăng {{ doneCount }}/{{ items.length }} lượt
        </p>
        <button type="button" class="pbtn is-main mt-4" @click="emit('close')">Xong</button>
      </section>
    </div>
  </div>

  <footer
    v-if="store.current"
    class="flex shrink-0 flex-wrap items-center gap-2 border-t border-black/30 bg-[#17212b] px-3 py-3 max-lg:[&>*]:flex-1 lg:px-4"
  >
    <template v-if="!waitLeft">
      <a
        v-if="group"
        :href="group.url"
        target="_blank"
        rel="noopener noreferrer"
        class="pbtn"
        :class="opened ? '' : 'is-main'"
        @click="(copyText(), (opened = true))"
      >
        <ExternalLink class="h-4 w-4" /> {{ opened ? 'Mở lại nhóm' : 'Chép và mở nhóm' }}
      </a>
      <button type="button" class="pbtn" :class="opened ? 'is-main' : ''" @click="finish('done')">
        <Check class="h-4 w-4" /> Đã đăng, tiếp
      </button>
    </template>
    <button type="button" class="pbtn lg:ml-auto" @click="finish('skipped')">
      <SkipForward class="h-4 w-4" /> Bỏ qua lượt này
    </button>
  </footer>
</template>
