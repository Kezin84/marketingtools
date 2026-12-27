<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { FlaskConical, Loader2, PenLine, Plus, Sparkles, Trash2 } from 'lucide-vue-next';
import AiModelDialog from '@/components/ai/AiModelDialog.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import NewsBell from '@/components/layout/NewsBell.vue';
import InfoRow from '@/components/nick/InfoRow.vue';
import NickBody from '@/components/nick/NickBody.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageGate from '@/components/page/PageGate.vue';
import PageHead from '@/components/page/PageHead.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import { useConfirmStore } from '@/stores/confirm';
import { useLayoutStore } from '@/stores/layout';
import { useToastStore } from '@/stores/toast';
import { aiApi, type AiModel, type AiModelsView } from '@/utils/aiApi';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import type { MoreItem } from '@/utils/moreMenu';
import { useNoPlatformBar } from '@/utils/noPlatformBar';
import { aiReplyPath, platformOf } from '@/utils/platform';
import { formatDateTimeVN } from '@/utils/time';

/** Danh sách model AI, khóa API và số token còn lại. Dùng chung cho mọi nền tảng. */
const POLL_MS = 5_000;

const ai = useAiReplyStore();
const layout = useLayoutStore();
useNoPlatformBar();
const confirm = useConfirmStore();
const toast = useToastStore();
const route = useRoute();
const replyPath = computed(() => aiReplyPath(platformOf(route.path)));

const view = ref<AiModelsView | null>(null);
const outdated = ref(false);
const loadError = ref('');
/** Tăng khi có lệnh mới, để câu trả lời cũ về muộn không ghi đè */
let version = 0;
let timer = 0;

function show(next: AiModelsView): void {
  version++;
  view.value = next;
  void ai.load();
}
async function load(): Promise<void> {
  const at = ++version;
  try {
    const next = await aiApi.models();
    if (at !== version || dragging.value) return;
    view.value = next;
    outdated.value = false;
    loadError.value = '';
  } catch (err) {
    if (at !== version) return;
    outdated.value = err instanceof WorkerOutdatedError;
    loadError.value = (err as Error).message;
  }
}
function plan(): void {
  timer = window.setTimeout(async () => {
    if (!document.hidden && !outdated.value && !busy.value && !dragging.value) await load();
    plan();
  }, POLL_MS);
}
onMounted(() => {
  void load();
  plan();
});
onBeforeUnmount(() => {
  version++;
  window.clearTimeout(timer);
  release();
});

const num = (n: number): string => Math.round(n).toLocaleString('vi-VN');
const leftOf = (m: AiModel): number => Math.max(0, m.quota - m.used);
const providerOf = (m: AiModel) => view.value?.providers.find((p) => p.id === m.provider);
const providerText = (m: AiModel): string => {
  const p = providerOf(m);
  return p ? `${p.name}, khoá ...${p.keyTail}` : '';
};
const summary = computed(() => {
  const on = view.value?.models.filter((m) => m.enabled && !m.out) || [];
  if (!on.length) return '';
  const free = on.filter((m) => m.quota > 0);
  const total = free.reduce((sum, m) => sum + leftOf(m), 0);
  return [
    free.length ? `Còn khoảng ${num(total)} token ở ${free.length} model` : '',
    free.length < on.length ? `${on.length - free.length} model không giới hạn` : '',
  ]
    .filter(Boolean)
    .join(', ');
});
function stateOf(m: AiModel): { label: string; tone: 'dim' | 'good' | 'wait' | 'bad' } {
  if (!m.enabled) return { label: 'Đang tắt', tone: 'dim' };
  if (m.out) return { label: 'Hết token', tone: 'bad' };
  if (m.active) return { label: 'Đang dùng', tone: 'good' };
  if (m.restUntil) return { label: 'Đang lỗi, tạm nghỉ', tone: 'wait' };
  return { label: 'Chờ tới lượt', tone: 'dim' };
}
const usedPart = (m: AiModel): number | null => (m.quota ? (m.used / m.quota) * 100 : null);

const picked = ref('');
/** Điện thoại đang hiện phần chi tiết */
const open = ref(false);
const current = computed(
  () =>
    view.value?.models.find((m) => m.id === picked.value) ||
    view.value?.models.find((m) => m.active) ||
    view.value?.models[0] ||
    null
);
function pick(id: string): void {
  if (justDropped) return;
  picked.value = id;
  open.value = true;
  keyOf.value = '';
}
const provider = computed(() => (current.value ? providerOf(current.value) : undefined));
const menu = computed<MoreItem[]>(() => {
  const m = current.value;
  return m
    ? [
        { label: 'Sửa', icon: PenLine, run: () => (editing.value = { model: m }) },
        { label: 'Xoá', icon: Trash2, run: () => void remove(m) },
      ]
    : [];
});

/** Mã model đang có lệnh chạy, để khóa nút của nó */
const busy = ref('');
async function run(id: string, fn: () => Promise<AiModelsView>, done = ''): Promise<void> {
  if (busy.value) return;
  busy.value = id;
  try {
    show(await fn());
    if (done) toast.success(done);
  } catch (err) {
    toast.error((err as Error).message);
    await load();
  } finally {
    busy.value = '';
  }
}
const toggle = (m: AiModel) => run(m.id, () => aiApi.switchModel(m.id, !m.enabled));
const test = (m: AiModel) => run(m.id, () => aiApi.testModel(m.id), `${m.model} trả lời được`);
async function remove(m: AiModel): Promise<void> {
  const lastOfKey = view.value?.models.filter((x) => x.provider === m.provider).length === 1;
  const ok = await confirm.ask({
    title: `Xoá ${m.model}?`,
    message: lastOfKey
      ? `Đây là model cuối dùng khoá ${providerOf(m)?.name || ''} này nên khoá cũng bị xoá theo.`
      : 'AI sẽ không dùng model này nữa. Khoá API vẫn giữ cho các model khác.',
    confirmText: 'Xoá',
    variant: 'danger',
  });
  if (!ok) return;
  await run(m.id, () => aiApi.deleteModel(m.id), 'Đã xoá model');
  if (!view.value?.models.some((x) => x.id === m.id)) open.value = false;
}

// ---- Thêm, sửa ----
const editing = ref<{ model?: AiModel } | null>(null);
function saved(next: AiModelsView): void {
  editing.value = null;
  show(next);
}

// ---- Kéo đổi thứ tự ----
const dragging = ref('');
let orderBefore = '';
/** Vừa thả tay sau khi kéo thì không tính là bấm vào dòng */
let justDropped = false;
const rows = ref<HTMLElement | null>(null);
const idsNow = (): string[] => view.value?.models.map((m) => m.id) || [];
function swap(from: number, to: number): void {
  const list = view.value?.models;
  if (!list || to < 0 || to >= list.length) return;
  const [m] = list.splice(from, 1);
  list.splice(to, 0, m);
}
function grab(e: PointerEvent, id: string): void {
  if (busy.value || e.button !== 0) return;
  orderBefore = idsNow().join();
  dragging.value = id;
  // Nghe ở window, vì dòng đang kéo bị đổi chỗ trong trang thì nút của nó không nhận tiếp được
  window.addEventListener('pointermove', drag);
  window.addEventListener('pointerup', drop);
  window.addEventListener('pointercancel', drop);
}
function release(): void {
  window.removeEventListener('pointermove', drag);
  window.removeEventListener('pointerup', drop);
  window.removeEventListener('pointercancel', drop);
}
function drag(e: PointerEvent): void {
  if (!dragging.value || !rows.value) return;
  const at = idsNow().indexOf(dragging.value);
  const middle = (i: number): number => {
    const box = rows.value?.children[i]?.getBoundingClientRect();
    return box ? box.top + box.height / 2 : NaN;
  };
  if (e.clientY < middle(at - 1)) swap(at, at - 1);
  else if (e.clientY > middle(at + 1)) swap(at, at + 1);
}
function drop(): void {
  release();
  if (!dragging.value) return;
  const id = dragging.value;
  dragging.value = '';
  if (idsNow().join() === orderBefore) return;
  justDropped = true;
  setTimeout(() => (justDropped = false));
  void run(id, () => aiApi.orderModels(idsNow()));
}
function nudge(id: string, by: number): void {
  if (busy.value) return;
  const at = idsNow().indexOf(id);
  const before = idsNow().join();
  swap(at, at + by);
  if (idsNow().join() !== before) void run(id, () => aiApi.orderModels(idsNow()));
}

// ---- Đổi khóa ----
const keyOf = ref('');
const newKey = ref('');
async function saveKey(): Promise<void> {
  const id = keyOf.value;
  if (!newKey.value.trim() || busy.value) return;
  busy.value = id;
  try {
    show(await aiApi.changeKey(id, newKey.value.trim()));
    keyOf.value = '';
    newKey.value = '';
    toast.success('Đã đổi khoá');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}
</script>

<template>
  <div class="h-full w-full">
    <PageColumns v-if="view" :open="open">
      <template #list>
        <ListPane title="Cài đặt AI" :sub="summary || 'Dùng chung mọi nền tảng'">
          <template #actions>
            <NewsBell class="max-lg:hidden" />
            <button
              type="button"
              class="icon-btn"
              title="Thêm model"
              aria-label="Thêm model"
              @click="editing = {}"
            >
              <Plus class="h-5 w-5" />
            </button>
          </template>
          <p
            v-if="view.stopped"
            role="alert"
            class="mx-1 mb-2 rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[13px] text-[#ffb4a8]"
          >
            {{ view.stopped }}
          </p>
          <div v-if="!view.models.length" class="px-4 py-10 text-center text-sm text-[#93a3b4]">
            <p>Chưa có model nào.</p>
            <button type="button" class="pbtn is-main mt-3" @click="editing = {}">
              Thêm model
            </button>
          </div>
          <div ref="rows" class="space-y-0.5">
            <ListRow
              v-for="(m, i) in view.models"
              :key="m.id"
              :title="m.model"
              :sub="stateOf(m).label"
              :sub-tone="stateOf(m).tone"
              :progress="usedPart(m)"
              :tone="m.out ? 'bad' : 'main'"
              :on="layout.isDesktop && current?.id === m.id"
              :class="dragging === m.id ? 'opacity-70' : ''"
              @click="pick(m.id)"
            >
              <template #lead>
                <button
                  type="button"
                  class="flex h-11 w-11 cursor-grab touch-none items-center justify-center rounded-full bg-white/10 text-sm font-bold text-white tabular-nums hover:bg-white/20 active:cursor-grabbing"
                  :aria-label="`${m.model} đang ở vị trí ${i + 1}. Kéo hoặc bấm mũi tên lên xuống để đổi thứ tự`"
                  title="Kéo để đổi thứ tự"
                  @pointerdown="grab($event, m.id)"
                  @keydown.up.prevent="nudge(m.id, -1)"
                  @keydown.down.prevent="nudge(m.id, 1)"
                >
                  {{ i + 1 }}
                </button>
              </template>
              <template #end>
                <SwitchToggle
                  small
                  :model-value="m.enabled"
                  :label="`Dùng ${m.model}`"
                  :disabled="busy !== ''"
                  @update:model-value="toggle(m)"
                />
              </template>
            </ListRow>
          </div>
          <template v-if="view.models.length > 1" #foot>
            <p class="text-[13px] text-[#93a3b4]">
              AI dùng số 1 trước, hết token thì tự xuống số dưới. Kéo con số để đổi thứ tự.
            </p>
          </template>
        </ListPane>
      </template>

      <template v-if="current">
        <PageHead back :title="current.model" :sub="providerText(current)" @back="open = false">
          <template #lead>
            <span
              class="flex h-10 w-10 items-center justify-center rounded-full bg-(--chat-main) text-white"
            >
              <Sparkles class="h-5 w-5" />
            </span>
          </template>
          <button type="button" class="pbtn" :disabled="busy !== ''" @click="test(current)">
            <Loader2 v-if="busy === current.id" class="h-4 w-4 animate-spin" />
            <FlaskConical v-else class="h-4 w-4" /> Gọi thử
          </button>
          <MoreMenu :items="menu" label="Thêm" />
        </PageHead>
        <NickBody>
          <section class="pcard">
            <InfoRow
              title="Dùng model này"
              :sub="stateOf(current).label"
              :tone="stateOf(current).tone"
            >
              <SwitchToggle
                :model-value="current.enabled"
                label="Dùng model này"
                :disabled="busy !== ''"
                @update:model-value="toggle(current)"
              />
            </InfoRow>
            <InfoRow
              title="Token đã dùng"
              :sub="
                current.quota
                  ? `${num(current.used)} trên ${num(current.quota)}, còn ${num(leftOf(current))}`
                  : `${num(current.used)}, không giới hạn`
              "
              :tone="current.out ? 'bad' : 'dim'"
            >
              <button type="button" class="pbtn" @click="editing = { model: current }">
                Sửa số
              </button>
              <template v-if="current.quota" #more>
                <div class="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div
                    class="h-full rounded-full transition-[width] duration-500"
                    :class="current.out ? 'bg-[#ff8a7a]' : 'bg-(--chat-tick)'"
                    :style="{ width: `${Math.min(100, usedPart(current) || 0)}%` }"
                  />
                </div>
              </template>
            </InfoRow>
            <InfoRow
              v-if="current.lastError"
              title="Lỗi gần nhất"
              :sub="`${formatDateTimeVN(current.lastAt)}: ${current.lastError}`"
              tone="wait"
            />
          </section>

          <section v-if="provider" class="pcard">
            <InfoRow
              :title="`Khoá API ${provider.name}`"
              :sub="`...${provider.keyTail}, ${provider.baseUrl}`"
            >
              <button
                type="button"
                class="pbtn"
                :aria-expanded="keyOf === provider.id"
                @click="((keyOf = keyOf === provider.id ? '' : provider.id), (newKey = ''))"
              >
                {{ keyOf === provider.id ? 'Thôi' : 'Đổi khoá' }}
              </button>
              <template #more>
                <form
                  v-if="keyOf === provider.id"
                  class="mt-3 flex gap-2"
                  @submit.prevent="saveKey"
                >
                  <input
                    v-model="newKey"
                    type="password"
                    autocomplete="new-password"
                    placeholder="Dán khoá mới"
                    :aria-label="`Khoá mới của ${provider.name}`"
                    class="field flex-1"
                  />
                  <button
                    type="submit"
                    class="pbtn is-main"
                    :disabled="!newKey.trim() || busy !== ''"
                  >
                    <Loader2 v-if="busy === provider.id" class="h-4 w-4 animate-spin" /> Lưu
                  </button>
                </form>
                <p class="mt-2.5 text-[13px] text-[#93a3b4]">
                  Khoá được mã hoá, chỉ lưu trên điện thoại chạy app. Tin của khách được gửi sang
                  {{ provider.name }} để AI trả lời.
                </p>
                <p v-if="provider.name === 'BytePlus'" class="mt-2 text-[13px] text-[#93a3b4]">
                  Trên BytePlus nhớ bật Free Tokens Only, hết phần miễn phí là tự dừng, không bị
                  tính tiền. App chỉ đếm phần nó dùng, nếu model đã dùng ở chỗ khác thì bấm Sửa số.
                </p>
              </template>
            </InfoRow>
          </section>

          <section class="pcard">
            <InfoRow title="Trả lời bằng AI" sub="Bật cho từng nick, ghi thông tin shop">
              <RouterLink :to="replyPath" class="pbtn">Mở trang đó</RouterLink>
            </InfoRow>
          </section>
        </NickBody>
      </template>
      <div v-else class="flex h-full items-center justify-center bg-[#0e1621] p-6 text-center">
        <div class="max-w-sm">
          <Sparkles class="mx-auto h-8 w-8 text-[#7f8fa0]" />
          <p class="mt-3 font-semibold text-white">Chưa có model nào</p>
          <p class="mt-1 text-sm text-[#93a3b4]">
            Bấm Thêm model rồi dán lệnh curl của nhà cung cấp, app tự lấy địa chỉ, khoá và tên
            model.
          </p>
          <button type="button" class="pbtn is-main mt-4" @click="editing = {}">Thêm model</button>
        </div>
      </div>
    </PageColumns>

    <PageGate
      v-else
      :loading="!outdated && !loadError"
      :title="outdated ? 'Điện thoại chưa có phần này' : 'Chưa kết nối được điện thoại'"
      :text="outdated ? 'Cài bản mới trên điện thoại rồi bấm Thử lại.' : loadError"
    >
      <button type="button" class="pbtn is-main" @click="load">Thử lại</button>
    </PageGate>

    <AiModelDialog
      v-if="editing && view"
      :model="editing.model"
      :providers="view.providers"
      @close="editing = null"
      @saved="saved"
    />
  </div>
</template>
