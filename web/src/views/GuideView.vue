<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { Check, ChevronDown, Copy, TriangleAlert } from 'lucide-vue-next';
import GuideText from '@/components/guide/GuideText.vue';
import { useAuthStore } from '@/stores/auth';
import { useToastStore } from '@/stores/toast';
import { DAILY_STEPS, GUIDE_PACKAGE, SETUP_STEPS, type GuideStep } from '@/utils/guide';

/** Hướng dẫn cài đặt toàn hệ thống. Nội dung nằm ở utils/guide.ts. */
const auth = useAuthStore();
const toast = useToastStore();

const DONE_KEY = 'telehub_guide_done';
const VALUES_KEY = 'telehub_guide_values';
function read<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) || 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
}

// ── Thông tin điền vào lệnh, chỉ lưu trên máy đang xem ──
const saved = read<{ ip?: string; user?: string }>(VALUES_KEY, {});
const values = reactive({ ip: saved.ip || '', user: saved.user || '', ban: GUIDE_PACKAGE });
const cleaned = computed(() => ({
  ip: values.ip.replace(/[^\w.:-]/g, ''),
  user: values.user.replace(/[^\w-]/g, ''),
  ban: values.ban.replace(/\D/g, '') || GUIDE_PACKAGE,
}));
watch(cleaned, ({ ip, user }) => localStorage.setItem(VALUES_KEY, JSON.stringify({ ip, user })));
const fill = (text: string): string =>
  text
    .replaceAll('{ip}', cleaned.value.ip || 'IP_DIEN_THOAI')
    .replaceAll('{user}', cleaned.value.user || 'TEN_TERMUX')
    .replaceAll('{ban}', cleaned.value.ban)
    .replaceAll('{email}', auth.user?.email || 'EMAIL_CUA_BAN')
    .replaceAll('{web}', window.location.origin);

// ── Đánh dấu bước đã xong ──
const done = ref<string[]>(read<string[]>(DONE_KEY, []));
watch(done, (ids) => localStorage.setItem(DONE_KEY, JSON.stringify(ids)));
const doneCount = computed(() => SETUP_STEPS.filter((s) => done.value.includes(s.id)).length);
const nextStep = (): string => SETUP_STEPS.find((s) => !done.value.includes(s.id))?.id || '';

const opened = ref<string[]>([nextStep()].filter(Boolean));
function toggle(id: string): void {
  opened.value = opened.value.includes(id)
    ? opened.value.filter((x) => x !== id)
    : [...opened.value, id];
}
async function goTo(id: string): Promise<void> {
  if (!opened.value.includes(id)) opened.value = [...opened.value, id];
  await nextTick();
  document.getElementById(`buoc-${id}`)?.scrollIntoView({ block: 'start' });
}
function toggleDone(id: string): void {
  if (done.value.includes(id)) {
    done.value = done.value.filter((x) => x !== id);
    return;
  }
  done.value = [...done.value, id];
  opened.value = opened.value.filter((x) => x !== id);
  const next = nextStep();
  if (next) void goTo(next);
}

const copied = ref('');
async function copy(key: string, raw: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(fill(raw));
  } catch {
    toast.error('Không chép được, hãy bôi đen rồi chép tay');
    return;
  }
  copied.value = key;
  window.setTimeout(() => copied.value === key && (copied.value = ''), 2_000);
  if (
    (raw.includes('{ip}') && !cleaned.value.ip) ||
    (raw.includes('{user}') && !cleaned.value.user)
  )
    toast.info('Điền IP và tên người dùng ở đầu trang để lệnh có sẵn thông tin của bạn');
}

const PARTS: Array<{ title: string; steps: GuideStep[]; numbered: boolean }> = [
  { title: 'Cài từ đầu', steps: SETUP_STEPS, numbered: true },
  { title: 'Khi đã chạy', steps: DAILY_STEPS, numbered: false },
];
const SYSTEM = [
  ['Trang web', 'Nơi bạn xem và bấm. Chạy trên Cloudflare, mở được ở máy nào cũng được.'],
  ['Điện thoại Android', 'Giữ các nick, gửi và nhận tin. Tắt máy này là mọi nick ngừng chạy.'],
  ['Firebase', 'Lo đăng nhập, lưu tin Telegram và gửi thông báo về máy bạn.'],
];
const input =
  'h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm';
</script>

<template>
  <div class="h-full overflow-y-auto bg-slate-950 p-4 text-sm text-slate-300 lg:p-6">
    <div class="mx-auto max-w-5xl">
      <header>
        <h1 class="text-lg font-bold text-white">Hướng dẫn</h1>
        <p class="mt-1 text-slate-400">
          Cài SUPER SONAI từ con số không, rồi cập nhật, sao lưu và sửa lỗi hay gặp.
        </p>
      </header>

      <section class="mt-5 grid gap-x-6 gap-y-3 sm:grid-cols-3" aria-label="Hệ thống gồm">
        <div v-for="[name, what] in SYSTEM" :key="name" class="border-t border-slate-700 pt-3">
          <h2 class="font-semibold text-white">{{ name }}</h2>
          <p class="mt-1 text-slate-400">{{ what }}</p>
        </div>
      </section>

      <section class="mt-6 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <h2 class="font-semibold text-white">Điền một lần để lệnh có sẵn thông tin</h2>
        <p class="mt-0.5 text-xs text-slate-400">
          Chỉ lưu trên máy này. Chưa có thì để trống, bước 4 chỉ cách lấy.
        </p>
        <div class="mt-3 grid gap-3 sm:grid-cols-3">
          <label class="text-xs text-slate-300"
            ><span class="mb-1.5 block">IP điện thoại (Tailscale)</span
            ><input v-model="values.ip" :class="input" placeholder="100.x.x.x" autocomplete="off"
          /></label>
          <label class="text-xs text-slate-300"
            ><span class="mb-1.5 block">Tên người dùng Termux</span
            ><input v-model="values.user" :class="input" placeholder="u0_a123" autocomplete="off"
          /></label>
          <label class="text-xs text-slate-300"
            ><span class="mb-1.5 block">Số bản của gói cài</span
            ><input v-model="values.ban" :class="input" inputmode="numeric" autocomplete="off"
          /></label>
        </div>
      </section>

      <div class="mt-6 gap-8 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav class="hidden lg:block" aria-label="Mục lục">
          <div class="sticky top-0 space-y-5">
            <div v-for="part in PARTS" :key="part.title">
              <p class="mb-1.5 px-2 font-semibold text-white">{{ part.title }}</p>
              <button
                v-for="(s, i) in part.steps"
                :key="s.id"
                type="button"
                class="flex w-full cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-left text-slate-300 hover:bg-slate-800 hover:text-white"
                @click="goTo(s.id)"
              >
                <span v-if="part.numbered" class="w-4 shrink-0 text-slate-400 tabular-nums">
                  <Check
                    v-if="done.includes(s.id)"
                    class="mt-0.5 h-4 w-4 text-emerald-400"
                    aria-label="Đã xong"
                  />
                  <template v-else>{{ i + 1 }}</template>
                </span>
                {{ s.title }}
              </button>
            </div>
          </div>
        </nav>

        <div class="min-w-0 space-y-8">
          <section v-for="part in PARTS" :key="part.title">
            <div class="mb-3 flex items-baseline justify-between gap-3">
              <h2 class="text-base font-bold text-white">{{ part.title }}</h2>
              <p v-if="part.numbered" class="text-xs text-slate-400 tabular-nums">
                Xong {{ doneCount }}/{{ part.steps.length }} bước
              </p>
            </div>
            <div class="space-y-2.5">
              <article
                v-for="(s, i) in part.steps"
                :id="`buoc-${s.id}`"
                :key="s.id"
                class="scroll-mt-2 rounded-2xl border border-slate-800 bg-slate-900/70"
              >
                <h3>
                  <button
                    type="button"
                    :aria-expanded="opened.includes(s.id)"
                    class="flex w-full cursor-pointer items-center gap-3 rounded-2xl p-4 text-left hover:bg-slate-800/50"
                    @click="toggle(s.id)"
                  >
                    <span
                      v-if="part.numbered"
                      class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold tabular-nums"
                      :class="
                        done.includes(s.id)
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-800 text-slate-200'
                      "
                    >
                      <Check v-if="done.includes(s.id)" class="h-4 w-4" aria-label="Đã xong" />
                      <template v-else>{{ i + 1 }}</template>
                    </span>
                    <span class="min-w-0 flex-1">
                      <span class="block font-semibold text-white">{{ s.title }}</span>
                      <span class="mt-0.5 block text-xs font-normal text-slate-400">{{
                        s.goal
                      }}</span>
                    </span>
                    <ChevronDown
                      class="h-5 w-5 shrink-0 text-slate-400 transition-transform"
                      :class="opened.includes(s.id) ? 'rotate-180' : ''"
                    />
                  </button>
                </h3>
                <div
                  v-if="opened.includes(s.id)"
                  class="space-y-3.5 border-t border-slate-800 p-4 leading-relaxed"
                >
                  <template v-for="(b, n) in s.blocks" :key="n">
                    <h4 v-if="b.kind === 'title'" class="pt-2 font-semibold text-white">
                      {{ b.text }}
                    </h4>
                    <p v-else-if="b.kind === 'text'"><GuideText :text="fill(b.text)" /></p>
                    <p
                      v-else-if="b.kind === 'warn'"
                      class="flex items-start gap-2.5 rounded-xl bg-amber-500/10 px-3 py-2.5 text-amber-100"
                    >
                      <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                      <GuideText :text="fill(b.text)" />
                    </p>
                    <component
                      :is="b.ordered ? 'ol' : 'ul'"
                      v-else-if="b.kind === 'list'"
                      class="space-y-2 pl-5 marker:text-slate-400"
                      :class="b.ordered ? 'list-decimal' : 'list-disc'"
                    >
                      <li v-for="(it, k) in b.items" :key="k" class="pl-1">
                        <GuideText :text="fill(it)" />
                      </li>
                    </component>
                    <figure v-else-if="b.kind === 'code'">
                      <div class="overflow-hidden rounded-xl border border-slate-700 bg-slate-950">
                        <div
                          class="flex items-center justify-between gap-2 border-b border-slate-800 pr-1 pl-3 text-xs text-slate-300"
                        >
                          {{ b.where }}
                          <button
                            type="button"
                            class="inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 font-semibold text-sky-400 hover:bg-slate-800"
                            @click="copy(`${s.id}-${n}`, b.code)"
                          >
                            <component
                              :is="copied === `${s.id}-${n}` ? Check : Copy"
                              class="h-4 w-4"
                            />{{ copied === `${s.id}-${n}` ? 'Đã chép' : 'Chép' }}
                          </button>
                        </div>
                        <pre
                          class="overflow-x-auto p-3 text-[13px] leading-6 whitespace-pre-wrap break-all text-slate-100"
                          >{{ fill(b.code) }}</pre>
                      </div>
                      <p v-if="b.note" class="mt-1.5 text-xs text-slate-400">{{ b.note }}</p>
                    </figure>
                    <table v-else class="block w-full text-left sm:table">
                      <thead class="hidden sm:table-header-group">
                        <tr>
                          <th
                            v-for="h in b.head"
                            :key="h"
                            class="border-b border-slate-700 py-2 pr-4 text-xs font-semibold text-slate-300"
                          >
                            {{ h }}
                          </th>
                        </tr>
                      </thead>
                      <tbody class="block sm:table-row-group">
                        <tr
                          v-for="(row, r) in b.rows"
                          :key="r"
                          class="block border-b border-slate-800 py-3 last:border-0 sm:table-row sm:py-0"
                        >
                          <td
                            v-for="(cell, c) in row"
                            :key="c"
                            class="py-0.5 align-top sm:table-cell sm:py-2.5 sm:pr-4"
                            :class="cell ? 'block' : 'hidden'"
                          >
                            <span
                              v-if="c > 0 && b.head.length > 2"
                              class="mr-1.5 text-xs text-slate-400 sm:hidden"
                              >{{ b.head[c] }}:</span
                            ><GuideText :text="fill(cell)" />
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </template>
                  <button
                    v-if="part.numbered"
                    type="button"
                    class="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-4 font-semibold transition"
                    :class="
                      done.includes(s.id)
                        ? 'border border-slate-700 text-slate-200 hover:bg-slate-800'
                        : 'bg-blue-600 text-white hover:bg-blue-500'
                    "
                    @click="toggleDone(s.id)"
                  >
                    <Check v-if="!done.includes(s.id)" class="h-4 w-4" />{{
                      done.includes(s.id) ? 'Đánh dấu chưa xong' : 'Xong bước này'
                    }}
                  </button>
                </div>
              </article>
            </div>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>
