<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, ScanSearch, Upload } from 'lucide-vue-next';
import AiNickAvatar from '@/components/ai/AiNickAvatar.vue';
import ChatOutreachPeople from '@/components/outreach/ChatOutreachPeople.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import type { OutreachDraft } from '@/stores/outreach';
import { useToastStore } from '@/stores/toast';
import {
  readPeople,
  type OutreachNick,
  type OutreachPlatform,
} from '@/utils/outreachApi';

/** Chọn người nhận: dán danh sách, chọn bạn bè, lấy từ nhóm đã quét. */
const props = defineProps<{
  draft: OutreachDraft;
  platform: OutreachPlatform;
  account: string;
  /** Chia cho nhiều nick */
  many: boolean;
  nicks: OutreachNick[];
  source: OutreachDraft['source'];
  canPick: boolean;
}>();
const HOW: Record<Exclude<OutreachPlatform, 'page'>, { label: string; hint: string }> = {
  zalo: { label: 'Số điện thoại', hint: '0912345678, Nguyễn An' },
  messenger: { label: 'Link Facebook hoặc UID', hint: 'facebook.com/nguyen.an, Nguyễn An' },
  instagram: { label: 'Link hoặc tên người dùng Instagram', hint: '@nguyen.an, Nguyễn An' },
  threads: { label: 'Link hoặc tên người dùng Threads', hint: '@nguyen.an, Nguyễn An' },
  whatsapp: { label: 'Số điện thoại', hint: '0912345678, Nguyễn An' },
};
const toast = useToastStore();
const fileInput = ref<HTMLInputElement | null>(null);
const sources = computed(() => [
  { id: 'paste', label: 'Số điện thoại' },
  ...(props.platform === 'whatsapp'
    ? [{ id: 'pick', label: 'Đã nhắn' }]
    : [
        { id: 'pick', label: 'Bạn bè' },
        { id: 'group', label: 'Từ nhóm' },
      ]),
]);
const parsed = computed(() =>
  props.platform === 'page'
    ? { people: [], bad: [], repeated: 0 }
    : readPeople(props.platform, props.draft.list)
);
function toggleNick(id: string): void {
  const list = props.draft.nicks;
  props.draft.nicks = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}
async function readFile(e: Event): Promise<void> {
  const el = e.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = '';
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    toast.error('Tệp danh sách tối đa 2 MB');
    return;
  }
  const text = (await file.text()).replace(/^\uFEFF/, '');
  // Tệp Excel đọc ra toàn ký tự lạ
  if (text.includes('\0')) {
    toast.error('Chỉ đọc được tệp .txt hoặc .csv. Với Excel, hãy lưu lại thành CSV.');
    return;
  }
  props.draft.list = [props.draft.list.trim(), text.trim()].filter(Boolean).join('\n');
}
</script>

<template>
  <div class="space-y-5">
    <section v-if="many" class="space-y-2.5">
      <h4 class="font-bold text-white">Gửi bằng {{ draft.nicks.length }}/{{ nicks.length }} nick</h4>
      <div class="max-h-64 space-y-0.5 overflow-y-auto rounded-xl bg-[#0e1621] p-1.5">
        <button
          v-for="n in nicks"
          :key="n.id"
          type="button"
          role="checkbox"
          :aria-checked="draft.nicks.includes(n.id)"
          class="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-white/5"
          @click="toggleNick(n.id)"
        >
          <AiNickAvatar :id="n.id" :platform="platform" :name="n.name" />
          <span class="min-w-0 flex-1 truncate font-semibold">{{ n.name }}</span>
          <span v-if="n.offline" class="text-xs text-[#ffc857]">Mất kết nối</span>
          <span
            class="flex h-5 w-5 items-center justify-center rounded-full border-2"
            :class="
              draft.nicks.includes(n.id)
                ? 'border-(--chat-main) bg-(--chat-main) text-white'
                : 'border-slate-500 text-transparent'
            "
            ><Check class="h-3 w-3 stroke-[3]"
          /></span>
        </button>
      </div>
    </section>

    <section class="space-y-3">
      <SegTabs
        v-if="canPick && platform !== 'page'"
        :model-value="source"
        :tabs="sources"
        label="Lấy người nhận từ đâu"
        @update:model-value="draft.source = $event as OutreachDraft['source']"
      />
      <template v-if="source === 'pick'">
        <p v-if="platform === 'page'" class="text-xs text-slate-400">
          Facebook chỉ cho Trang nhắn khách đã nhắn cho Trang trong 24 giờ qua.
        </p>
        <ChatOutreachPeople
          :key="`${platform}:${account}`"
          v-model="draft.picked"
          :platform="platform"
          :account="account"
        />
      </template>
      <template v-else-if="source === 'group'">
        <template v-if="draft.group">
          <p>
            <b class="text-white">{{ draft.group.people.length }}</b> người từ nhóm
            <b class="text-white">{{ draft.group.name }}</b>
          </p>
          <p class="line-clamp-3 text-xs text-slate-400">
            {{
              draft.group.people
                .slice(0, 20)
                .map((p) => p.name || 'Chưa rõ tên')
                .join(', ')
            }}
          </p>
        </template>
        <p v-else class="text-slate-400">Quét một nhóm rồi chọn người muốn nhắn.</p>
        <RouterLink to="/zalo/groups" class="chip">
          <ScanSearch class="h-3.5 w-3.5" />
          {{ draft.group ? 'Quét lại hoặc chọn nhóm khác' : 'Quét nhóm' }}
        </RouterLink>
      </template>
      <template v-else-if="platform !== 'page'">
        <textarea
          v-model="draft.list"
          rows="10"
          :aria-label="HOW[platform].label"
          :placeholder="`${HOW[platform].label}. Mỗi dòng một người, thêm tên sau dấu phẩy nếu có:\n${HOW[platform].hint}`"
          class="field resize-y leading-relaxed"
        />
        <div class="flex flex-wrap items-center gap-2 text-[13px]">
          <button type="button" class="chip" @click="fileInput?.click()">
            <Upload class="h-3.5 w-3.5" /> Tải tệp .txt, .csv
          </button>
          <span v-if="draft.list.trim()">
            <b class="text-white">{{ parsed.people.length }}</b> người<template v-if="parsed.repeated"
              >, bỏ {{ parsed.repeated }} người trùng</template
            >
          </span>
          <input
            ref="fileInput"
            type="file"
            accept=".txt,.csv,text/plain,text/csv"
            class="hidden"
            @change="readFile"
          />
        </div>
        <p v-if="parsed.bad.length" class="text-xs break-words text-[#ffd98a]">
          {{ parsed.bad.length }} dòng không đọc được, sẽ bị bỏ qua:
          {{
            parsed.bad
              .slice(0, 3)
              .map((b) => b.slice(0, 40))
              .join(' · ')
          }}
        </p>
      </template>
    </section>
  </div>
</template>
