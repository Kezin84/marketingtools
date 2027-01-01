<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ArrowLeft,
  Columns3,
  FileDown,
  FileUp,
  ListRestart,
  Loader2,
  PencilLine,
  Plus,
  Search,
  Table2,
  Trash2,
} from 'lucide-vue-next';
import FlowImage from '@/components/browser/flow/FlowImage.vue';
import NewTableDialog from '@/components/browser/flow/NewTableDialog.vue';
import TableNameDialog from '@/components/browser/flow/TableNameDialog.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ListRow from '@/components/page/ListRow.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useLayoutStore } from '@/stores/layout';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcFlowStore } from '@/stores/pcFlow';
import { usePcScriptsStore } from '@/stores/pcScripts';
import { useToastStore } from '@/stores/toast';
import { foldText } from '@/utils/listChips';
import type { MoreItem } from '@/utils/moreMenu';
import { pcFlowApi, type FlowRow, type FlowTable } from '@/utils/pcFlowApi';
import { flatSteps } from '@/utils/pcSteps';
import { readSheet } from '@/utils/sheetFile';
import { formatShortTime } from '@/utils/time';

/** Mục Bảng dữ liệu: nơi kịch bản lấy việc cần làm và ghi kết quả vào. */
const flow = usePcFlowStore();
const browser = usePcBrowserStore();
const scripts = usePcScriptsStore();
const layout = useLayoutStore();
const toast = useToastStore();
const confirmModal = useConfirmStore();

const openId = ref('');
const table = ref<FlowTable | null>(null);
const loading = ref(false);
async function load(quiet = false): Promise<void> {
  const id = openId.value;
  if (!id) {
    table.value = null;
    return;
  }
  if (!quiet) loading.value = true;
  try {
    const res = await pcFlowApi.table(browser.conn, id);
    if (id === openId.value && !editing.value) table.value = res.table;
  } catch (err) {
    if (!quiet) toast.error((err as Error).message);
  } finally {
    loading.value = false;
  }
}
watch(openId, () => {
  table.value = null;
  editing.value = null;
  filter.value = 'all';
  search.value = '';
  limit.value = PAGE;
  void load();
});
watch(
  () => [layout.isDesktop, flow.tables.length] as const,
  () => {
    if (openId.value && !flow.tables.some((t) => t.id === openId.value)) openId.value = '';
    if (layout.isDesktop && !openId.value) openId.value = flow.tables[0]?.id || '';
  },
  { immediate: true }
);
watch(
  () => Boolean(openId.value),
  (on) => (layout.paneOpen = on),
  { immediate: true }
);
onMounted(() => void flow.load());
// Kịch bản đang ghi vào bảng thì cập nhật luôn cho thấy
const timer = window.setInterval(() => {
  if (document.hidden || !scripts.activeRuns.length) return;
  void load(true);
  void flow.load();
}, 4_000);
onBeforeUnmount(() => {
  window.clearInterval(timer);
  layout.paneOpen = false;
});
const user = computed(() => {
  const run = scripts.activeRuns.find((r) => {
    const w = scripts.byId(r.workflowId);
    return w && flatSteps(w.steps).some((s) => s.step.params.tableId === openId.value);
  });
  return run
    ? `Kịch bản ${run.workflowName} đang chạy${run.row ? `, ${run.row.toLowerCase()}` : ''}`
    : '';
});

// ---- Lọc ----
const PAGE = 200;
const limit = ref(PAGE);
const search = ref('');
const filter = ref('all');
const FILTERS: Array<{ id: string; label: string; test: (r: FlowRow) => boolean }> = [
  { id: 'all', label: 'Tất cả', test: () => true },
  { id: 'new', label: 'Chưa chạy', test: (r) => !r.run },
  { id: 'ok', label: 'Đã xong', test: (r) => r.run?.ok === true },
  { id: 'bad', label: 'Bị hỏng', test: (r) => r.run?.ok === false },
];
const counts = computed(() =>
  FILTERS.map((f) => ({ ...f, n: table.value?.rows.filter(f.test).length || 0 })).filter(
    (f) => f.n || f.id === 'all'
  )
);
const found = computed(() => {
  const test = FILTERS.find((f) => f.id === filter.value)!.test;
  const q = foldText(search.value.trim());
  return (table.value?.rows || [])
    .map((row, i) => ({ row, no: i + 1 }))
    .filter((x) => test(x.row) && (!q || foldText(Object.values(x.row.c).join(' ')).includes(q)));
});
const shown = computed(() => found.value.slice(0, limit.value));
/** Đã có dòng nào chạy qua thì mới hiện cột kết quả */
const ran = computed(() => table.value?.rows.some((r) => r.run));

const moneyCols = computed(
  () =>
    new Set(
      (table.value?.cols || []).filter((c) =>
        /(^| )(gia|tien|tong|phi|von|lai|chenh|so luong)( |$)/.test(foldText(c))
      )
    )
);
const pretty = (col: string, v: string): string =>
  moneyCols.value.has(col) && /^-?\d{4,12}$/.test(v) ? Number(v).toLocaleString('vi-VN') : v;
const isLink = (v: string): boolean => /^https?:\/\/\S+$/.test(v);

// ---- Sửa ô ----
const editing = ref<{ rowId: string; col: string } | null>(null);
const text = ref('');
const grid = ref<HTMLElement | null>(null);
const isAt = (row: FlowRow, col: string): boolean =>
  editing.value?.rowId === row.id && editing.value.col === col;
async function edit(row: FlowRow, col: string): Promise<void> {
  if (row.c[col]?.startsWith('anh:')) return;
  editing.value = { rowId: row.id, col };
  text.value = row.c[col] || '';
  await nextTick();
  grid.value?.querySelector<HTMLInputElement>('[data-edit]')?.focus();
}
async function save(move = 0): Promise<void> {
  const e = editing.value;
  const t = table.value;
  if (!e || !t) return;
  editing.value = null;
  const at = t.rows.findIndex((r) => r.id === e.rowId);
  const row = t.rows[at];
  if (!row) return;
  const old = row.c[e.col] || '';
  const next = text.value.trim();
  if (next !== old) {
    row.c[e.col] = next;
    pcFlowApi.patchRow(browser.conn, t.id, row.id, { [e.col]: next }).catch((err: Error) => {
      row.c[e.col] = old;
      toast.error(err.message);
    });
  }
  const col = t.cols[t.cols.indexOf(e.col) + move];
  if (move && col) await edit(row, col);
}

async function safe(job: () => Promise<unknown>, done = ''): Promise<void> {
  try {
    await job();
    await Promise.all([load(true), flow.load()]);
    if (done) toast.success(done);
  } catch (err) {
    toast.error((err as Error).message);
  }
}
async function addRow(): Promise<void> {
  const t = table.value;
  if (!t) return;
  try {
    const { rows } = await pcFlowApi.addRows(browser.conn, t.id, [{}]);
    t.rows.push(...rows);
    filter.value = 'all';
    search.value = '';
    limit.value = Math.max(limit.value, t.rows.length);
    void flow.load();
    await edit(t.rows[t.rows.length - 1]!, t.cols[0]!);
    grid.value?.querySelector('[data-edit]')?.scrollIntoView({ block: 'nearest' });
  } catch (err) {
    toast.error((err as Error).message);
  }
}
const removeRow = (row: FlowRow): Promise<void> =>
  safe(() => pcFlowApi.removeRows(browser.conn, openId.value, [row.id]));

// ---- Cột và cả bảng ----
const naming = ref<{ kind: 'table' | 'col' | 'add'; old: string } | null>(null);
const adding = ref(false);
async function named(name: string): Promise<void> {
  const n = naming.value!;
  const t = table.value!;
  naming.value = null;
  await safe(() =>
    pcFlowApi.patchTable(
      browser.conn,
      t.id,
      n.kind === 'table'
        ? { name }
        : n.kind === 'col'
          ? { rename: { from: n.old, to: name } }
          : { cols: [...t.cols, name] }
    )
  );
}
async function removeCol(col: string): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xoá cột "${col}"?`,
    message: 'Mọi thứ ghi trong cột này mất theo, không lấy lại được.',
    confirmText: 'Xoá cột',
    variant: 'danger',
  });
  if (!ok) return;
  const cols = table.value!.cols.filter((c) => c !== col);
  await safe(() => pcFlowApi.patchTable(browser.conn, openId.value, { cols }));
}
async function removeTable(): Promise<void> {
  const t = table.value!;
  const used = scripts.workflows.filter((w) =>
    flatSteps(w.steps).some((s) => s.step.params.tableId === t.id)
  );
  const ok = await confirmModal.ask({
    title: `Xoá bảng "${t.name}"?`,
    message: used.length
      ? `${used.length} kịch bản đang dùng bảng này sẽ không chạy được: ${used.map((w) => w.name).join(', ')}.`
      : `${t.rows.length} dòng sẽ mất, không lấy lại được.`,
    confirmText: 'Xoá bảng',
    variant: 'danger',
  });
  if (!ok) return;
  await safe(async () => {
    await pcFlowApi.removeTable(browser.conn, t.id);
    openId.value = '';
  }, 'Đã xoá bảng');
}
async function clearRows(): Promise<void> {
  const t = table.value!;
  const ok = await confirmModal.ask({
    title: `Xoá hết ${t.rows.length} dòng?`,
    message: 'Bảng và các cột vẫn còn, chỉ xoá các dòng. Không lấy lại được.',
    confirmText: 'Xoá hết dòng',
    variant: 'danger',
  });
  if (ok)
    await safe(() =>
      pcFlowApi.removeRows(
        browser.conn,
        t.id,
        t.rows.map((r) => r.id)
      )
    );
}
const colMenu = (col: string): MoreItem[] => [
  { label: 'Đổi tên cột', icon: PencilLine, run: () => (naming.value = { kind: 'col', old: col }) },
  {
    label: 'Xoá cột',
    icon: Trash2,
    disabled: table.value!.cols.length < 2,
    run: () => void removeCol(col),
  },
];
const menu = computed<MoreItem[]>(() => [
  ...(layout.isDesktop
    ? []
    : [
        { label: 'Nhập Excel', icon: FileUp, run: () => choose(false) },
        { label: 'Xuất Excel', icon: FileDown, run: () => void exportFile() },
      ]),
  {
    label: 'Đổi tên bảng',
    icon: PencilLine,
    run: () => (naming.value = { kind: 'table', old: table.value!.name }),
  },
  { label: 'Thêm cột', icon: Columns3, run: () => (naming.value = { kind: 'add', old: '' }) },
  {
    label: 'Coi như chưa chạy dòng nào',
    icon: ListRestart,
    disabled: !ran.value,
    run: () => void safe(() => pcFlowApi.resetRows(browser.conn, openId.value), 'Đã đặt lại'),
  },
  {
    label: 'Xoá hết dòng',
    icon: Trash2,
    disabled: !table.value?.rows.length,
    run: () => void clearRows(),
  },
  { label: 'Xoá bảng', icon: Trash2, run: () => void removeTable() },
]);

// ---- Excel ----
const picker = ref<HTMLInputElement | null>(null);
const busy = ref('');
let asNew = false;
function choose(fresh: boolean): void {
  asNew = fresh;
  picker.value?.click();
}
async function importFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  busy.value = 'Đang đọc tệp';
  try {
    const sheet = (await readSheet(file)).filter((r) => r.some((c) => c.trim()));
    if (sheet.length < 2) throw new Error('Tệp cần dòng đầu là tên cột, từ dòng hai là dữ liệu');
    const seen = new Map<string, number>();
    const head = sheet[0]!.map((h, i) => {
      const name = h.trim().replace(/[{}]/g, '').slice(0, 60) || `Cột ${i + 1}`;
      const n = (seen.get(name) || 0) + 1;
      seen.set(name, n);
      return n > 1 ? `${name} ${n}` : name;
    });
    let id = openId.value;
    if (asNew || !table.value) {
      const name = file.name.replace(/\.[^.]+$/, '').slice(0, 80);
      id = (await pcFlowApi.createTable(browser.conn, name, head)).table.id;
    } else {
      const more = head.filter((h) => !table.value!.cols.includes(h));
      if (more.length) {
        await pcFlowApi.patchTable(browser.conn, id, { cols: [...table.value.cols, ...more] });
      }
    }
    const rows = sheet.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
    // Gửi từng phần cho nhẹ, mỗi phần dưới nửa MB
    for (let i = 0; i < rows.length;) {
      const part: typeof rows = [];
      let size = 0;
      while (i < rows.length && part.length < 500 && size < 300_000) {
        size += JSON.stringify(rows[i]).length;
        part.push(rows[i++]!);
      }
      busy.value = `Đang nhập ${i} trên ${rows.length} dòng`;
      await pcFlowApi.addRows(browser.conn, id, part);
    }
    await flow.load();
    if (openId.value === id) await load(true);
    else openId.value = id;
    toast.success(`Đã nhập ${rows.length} dòng`);
  } catch (err) {
    toast.error((err as Error).message);
    void flow.load();
  } finally {
    busy.value = '';
  }
}
async function exportFile(): Promise<void> {
  const t = table.value!;
  busy.value = 'Đang xuất';
  try {
    const url = URL.createObjectURL(await pcFlowApi.excel(browser.conn, t.id));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${t.name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'bang'}.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}
</script>

<template>
  <div class="relative flex min-h-0 flex-1">
    <input ref="picker" type="file" accept=".xlsx,.csv,.txt" class="hidden" @change="importFile" />
    <aside
      class="flex w-full shrink-0 flex-col border-r border-black/30 bg-[#17212b] lg:w-[250px]"
      aria-label="Các bảng"
    >
      <div class="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
        <ListRow
          v-for="t in flow.tables"
          :key="t.id"
          :title="t.name"
          :sub="`${t.count} dòng`"
          :icon="Table2"
          :on="layout.isDesktop && t.id === openId"
          @click="openId = t.id"
        />
        <div v-if="!flow.tables.length" class="px-3 py-6 text-[#a9b8c7]">
          <Loader2 v-if="!flow.state && !flow.outdated" class="mx-auto h-5 w-5 animate-spin" />
          <template v-else>
            Chưa có bảng nào. Bảng dùng để ghi những thứ cần làm lần lượt, ví dụ danh sách link sản
            phẩm, và để kịch bản ghi kết quả vào.
          </template>
        </div>
        <div class="flex flex-wrap gap-2 px-1 pt-2">
          <button type="button" class="pbtn flex-1" @click="adding = true">
            <Plus class="h-4 w-4" />
            Bảng mới
          </button>
          <button type="button" class="pbtn flex-1" :disabled="Boolean(busy)" @click="choose(true)">
            <FileUp class="h-4 w-4" />
            Từ Excel
          </button>
        </div>
      </div>
    </aside>

    <section
      v-if="openId"
      class="flex min-w-0 flex-1 flex-col max-lg:absolute max-lg:inset-0 max-lg:z-20 max-lg:bg-[#0e1621]"
      :aria-label="table?.name || 'Bảng'"
    >
      <header
        class="flex shrink-0 flex-wrap items-center gap-2 border-b border-black/30 bg-[#17212b] px-2 py-2.5 lg:pl-4"
      >
        <button
          type="button"
          class="icon-btn lg:hidden"
          aria-label="Về danh sách"
          @click="openId = ''"
        >
          <ArrowLeft class="h-5 w-5" />
        </button>
        <div class="min-w-0 flex-1">
          <h2 class="truncate text-[15.5px] font-bold text-white">{{ table?.name }}</h2>
          <p class="truncate text-[13px] text-[#a9b8c7]">
            {{ busy || user || 'Bấm vào ô nào cũng sửa được' }}
          </p>
        </div>
        <button
          type="button"
          class="pbtn max-lg:hidden"
          :disabled="Boolean(busy) || !table"
          @click="choose(false)"
        >
          <FileUp class="h-4 w-4" />
          Nhập Excel
        </button>
        <button
          type="button"
          class="pbtn max-lg:hidden"
          :disabled="Boolean(busy) || !table"
          @click="exportFile"
        >
          <FileDown class="h-4 w-4" />
          Xuất Excel
        </button>
        <button type="button" class="pbtn is-main" :disabled="!table" @click="addRow">
          <Plus class="h-4 w-4" />
          Thêm dòng
        </button>
        <MoreMenu v-if="table" :items="menu" label="Việc với bảng này" />
      </header>
      <div class="flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3 lg:px-4">
        <button
          v-for="f in counts"
          :key="f.id"
          type="button"
          class="chip"
          :class="filter === f.id ? 'is-on' : ''"
          @click="filter = f.id"
        >
          {{ f.label }} {{ f.n }}
        </button>
        <label
          class="ml-auto flex h-[34px] w-56 items-center gap-2 rounded-full bg-[#17212b] px-3 ring-(--chat-accent) focus-within:ring-1 max-lg:w-full"
        >
          <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
          <input
            v-model="search"
            type="search"
            placeholder="Tìm trong bảng"
            aria-label="Tìm trong bảng"
            class="w-full min-w-0 bg-transparent text-[13.5px] outline-none placeholder:text-[#93a3b4] max-lg:text-base"
          />
        </label>
      </div>
      <div ref="grid" class="min-h-0 flex-1 overflow-auto p-3 lg:p-4">
        <Loader2 v-if="loading" class="mx-auto mt-10 h-6 w-6 animate-spin text-[#a9b8c7]" />
        <template v-else-if="table">
          <table
            class="w-full border-separate border-spacing-0 rounded-2xl bg-[#17212b] text-[13.5px]"
          >
            <thead>
              <tr class="text-left text-[#a9b8c7]">
                <th class="w-12 px-3 py-2 font-medium">
                  <span class="sr-only">Số thứ tự</span>
                </th>
                <th v-for="c in table.cols" :key="c" class="px-1 py-1 font-medium">
                  <span
                    class="flex items-center gap-0.5"
                    :class="moneyCols.has(c) ? 'justify-end' : ''"
                  >
                    <span class="px-2 whitespace-nowrap">{{ c }}</span>
                    <span class="col-menu">
                      <MoreMenu :items="colMenu(c)" :label="`Việc với cột ${c}`" />
                    </span>
                  </span>
                </th>
                <th v-if="ran" class="px-3 py-2 font-medium">Kết quả</th>
                <th v-if="ran" class="px-3 py-2 font-medium">Lúc</th>
                <th class="w-10"><span class="sr-only">Xoá</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="x in shown" :key="x.row.id" class="group">
                <td class="px-3 tabular-nums text-[#93a3b4]">{{ x.no }}</td>
                <td v-for="c in table.cols" :key="c" class="max-w-72 min-w-24 px-1 py-1">
                  <input
                    v-if="isAt(x.row, c)"
                    v-model="text"
                    data-edit
                    type="text"
                    class="field !rounded-lg !px-2 !py-1.5"
                    :aria-label="`${c}, dòng ${x.no}`"
                    @keydown.enter.prevent="save()"
                    @keydown.tab.prevent="save($event.shiftKey ? -1 : 1)"
                    @keydown.esc.stop.prevent="editing = null"
                    @blur="isAt(x.row, c) && save()"
                  />
                  <FlowImage
                    v-else-if="x.row.c[c]?.startsWith('anh:')"
                    :path="`tables/${table.id}/img/${x.row.c[c]!.slice(4)}`"
                    :label="`${c}, dòng ${x.no}`"
                    class="h-10 !rounded-md"
                  />
                  <button
                    v-else
                    type="button"
                    class="block min-h-9 w-full cursor-text truncate rounded-lg px-2 text-left hover:bg-white/6 focus-visible:outline-2 focus-visible:outline-(--chat-tick)"
                    :class="[
                      isLink(x.row.c[c] || '') ? 'text-[#8fd0ff]' : 'text-slate-100',
                      moneyCols.has(c) ? 'text-right tabular-nums' : '',
                    ]"
                    :title="x.row.c[c]"
                    :aria-label="`${c}, dòng ${x.no}: ${x.row.c[c] || 'trống'}`"
                    @click="edit(x.row, c)"
                  >
                    {{ pretty(c, x.row.c[c] || '') }}
                  </button>
                </td>
                <td v-if="ran" class="max-w-60 px-3">
                  <span
                    class="inline-block max-w-full truncate rounded-full px-2.5 py-0.5 text-[13px] font-semibold"
                    :class="
                      !x.row.run
                        ? 'bg-white/8 text-[#c4d1dd]'
                        : x.row.run.ok
                          ? 'bg-[#1d4a35] text-[#7ee0a0]'
                          : 'bg-[#4d2828] text-[#ffb4a8]'
                    "
                    :title="x.row.run?.note"
                    >{{
                      !x.row.run ? 'Chưa chạy' : x.row.run.ok ? 'Xong' : x.row.run.note || 'Bị hỏng'
                    }}</span
                  >
                </td>
                <td v-if="ran" class="px-3 whitespace-nowrap text-[#a9b8c7]">
                  {{ x.row.run ? formatShortTime(x.row.run.at) : '' }}
                </td>
                <td>
                  <button
                    type="button"
                    class="icon-btn lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100"
                    :aria-label="`Xoá dòng ${x.no}`"
                    @click="removeRow(x.row)"
                  >
                    <Trash2 class="h-4 w-4" />
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-if="!shown.length" class="py-8 text-center text-[#a9b8c7]">
            {{
              table.rows.length
                ? 'Không có dòng nào khớp.'
                : 'Bảng chưa có dòng nào. Thêm dòng, nhập từ Excel, hoặc để kịch bản ghi vào.'
            }}
          </p>
          <button
            v-if="found.length > shown.length"
            type="button"
            class="pbtn mx-auto mt-3 flex"
            @click="limit += PAGE"
          >
            Xem thêm, còn {{ found.length - shown.length }} dòng
          </button>
        </template>
      </div>
    </section>
    <div
      v-else
      class="hidden flex-1 flex-col items-center justify-center gap-3 text-[#a9b8c7] lg:flex"
    >
      <Table2 class="h-10 w-10 opacity-50" />
      Tạo bảng mới hoặc lấy từ tệp Excel.
    </div>

    <NewTableDialog
      v-if="adding"
      @close="adding = false"
      @made="
        (id) => {
          adding = false;
          openId = id;
        }
      "
    />
    <TableNameDialog
      v-if="naming"
      :title="
        naming.kind === 'table'
          ? 'Đổi tên bảng'
          : naming.kind === 'col'
            ? 'Đổi tên cột'
            : 'Thêm cột'
      "
      :old="naming.old"
      :note="naming.kind === 'col' ? 'Kịch bản nào đang ghi tên cột cũ thì phải chọn lại cột.' : ''"
      @close="naming = null"
      @save="named"
    />
  </div>
</template>

<style scoped>
tbody td {
  border-top: 1px solid rgb(255 255 255 / 0.06);
}
.col-menu :deep(.icon-btn) {
  width: 28px;
  height: 28px;
}
</style>
