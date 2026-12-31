<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, CircleAlert, Copy, FileSpreadsheet, Loader2, UserPlus } from 'lucide-vue-next';
import InvitePick from '@/components/people/InvitePick.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import { usePeopleStore } from '@/stores/people';
import { useToastStore } from '@/stores/toast';
import type { NewInvite } from '@/utils/peopleApi';
import { readPeopleRows, readPeopleText } from '@/utils/peopleInput';
import { readSheet } from '@/utils/sheetFile';

/** Đưa danh sách có sẵn vào hàng chờ: dán chữ hoặc lấy từ tệp Excel. */
const emit = defineEmits<{ close: []; added: [] }>();
const store = usePeopleStore();
const toast = useToastStore();

const text = ref('');
const picker = ref<HTMLInputElement | null>(null);
const reading = ref(false);
/** Tên người trong tệp Excel, ô dán chỉ hiện link */
const names = new Map<string, string>();
const showBad = ref(false);

const found = computed(() => readPeopleText(text.value));
const people = computed<NewInvite[]>(() =>
  found.value.people.map((p) => ({ ...p, name: p.name || names.get(p.uid || p.url) || '' }))
);

async function takeFile(e: Event): Promise<void> {
  const box = e.target as HTMLInputElement;
  const file = box.files?.[0];
  box.value = '';
  if (!file) return;
  reading.value = true;
  try {
    const got = readPeopleRows(await readSheet(file));
    if (!got.people.length) {
      toast.error('Không thấy link trang cá nhân hoặc UID nào trong tệp này');
      return;
    }
    for (const p of got.people) if (p.name) names.set(p.uid || p.url, p.name);
    text.value = [
      text.value.trim(),
      ...got.people.map((p) => p.uid || p.url.replace('https://www.', '')),
    ]
      .filter(Boolean)
      .join('\n');
    toast.success(
      `Lấy được ${got.people.length} người${got.bad.length ? `, bỏ ${got.bad.length} dòng không có link hoặc UID` : ''}`
    );
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    reading.value = false;
  }
}
async function save(): Promise<void> {
  const done = await store.invite(people.value, store.pickedNicks, 'Danh sách bạn dán');
  if (!done) return;
  emit('added');
  emit('close');
}
</script>

<template>
  <PageDialog title="Dán danh sách để kết bạn" sub="Mỗi dòng một người" wide @close="emit('close')">
    <div class="space-y-4">
      <div>
        <textarea
          v-model="text"
          rows="6"
          class="field resize-y"
          placeholder="Link trang cá nhân, UID hoặc tên người dùng"
          aria-label="Danh sách người muốn kết bạn"
        />
        <button type="button" class="pbtn mt-2" :disabled="reading" @click="picker?.click()">
          <Loader2 v-if="reading" class="h-4 w-4 animate-spin" />
          <FileSpreadsheet v-else class="h-4 w-4" /> Lấy từ tệp Excel
        </button>
        <input
          ref="picker"
          type="file"
          accept=".xlsx,.csv,.txt"
          class="hidden"
          aria-label="Chọn tệp Excel"
          @change="takeFile"
        />
      </div>
      <ul v-if="text.trim()" class="space-y-2">
        <li class="flex items-center gap-2.5">
          <Check class="h-4 w-4 shrink-0 text-[#7ee0a0]" /> Đọc được {{ people.length }} người
        </li>
        <li v-if="found.dup" class="flex items-center gap-2.5">
          <Copy class="h-4 w-4 shrink-0 text-[#ffc857]" /> Trùng {{ found.dup }} người, chỉ giữ một
        </li>
        <li v-if="found.bad.length">
          <div class="flex items-center gap-2.5">
            <CircleAlert class="h-4 w-4 shrink-0 text-[#ff9d8f]" />
            <span class="flex-1">{{ found.bad.length }} dòng không đúng</span>
            <button
              type="button"
              class="cursor-pointer text-[13px] font-semibold text-(--chat-tick)"
              @click="showBad = !showBad"
            >
              {{ showBad ? 'Ẩn' : 'Xem' }}
            </button>
          </div>
          <p
            v-if="showBad"
            class="mt-1.5 ml-6.5 max-h-28 overflow-y-auto rounded-lg bg-[#0e1621] px-3 py-2 text-[13px] break-all whitespace-pre-line text-[#ffb4a8]"
          >
            {{ found.bad.slice(0, 50).join('\n') }}
          </p>
        </li>
      </ul>
      <InvitePick :count="people.length" />
    </div>
    <template #foot>
      <button
        type="button"
        class="pbtn is-main w-full"
        :disabled="!people.length || !store.pickedNicks.length || store.acting"
        @click="save"
      >
        <Loader2 v-if="store.acting" class="h-4 w-4 animate-spin" />
        <UserPlus v-else class="h-4 w-4" />
        {{ people.length ? `Đưa ${people.length} người vào hàng chờ` : 'Đưa vào hàng chờ' }}
      </button>
    </template>
  </PageDialog>
</template>
