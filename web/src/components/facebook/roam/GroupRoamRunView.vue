<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  ArrowLeft,
  ExternalLink,
  Pause,
  Pencil,
  Play,
  Repeat,
  Search,
  Trash2,
  Users,
} from 'lucide-vue-next';
import ActorFace from '@/components/facebook/groupposts/ActorFace.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useGroupRoamsStore } from '@/stores/groupRoams';
import { reactionLabel } from '@/utils/commentRunApi';
import type { GroupRoam, GroupRoamLog } from '@/utils/groupRoamApi';
import { foldText } from '@/utils/listChips';
import type { MoreItem } from '@/utils/moreMenu';
import { shortClock } from '@/utils/restTime';

/** Màn chi tiết và nhật ký của một lượt dạo nhóm (luồng Chọn nhóm) */
const props = defineProps<{ roam: GroupRoam }>();
const emit = defineEmits<{ back: []; edit: [] }>();

const store = useGroupRoamsStore();
const confirm = useConfirmStore();

const filter = ref<'all' | 'sent' | 'failed'>('all');
const search = ref('');
const limit = ref(50);
const infoOpen = ref(false);
const root = ref<HTMLElement | null>(null);
const width = ref(0);
let watcher: ResizeObserver | null = null;
onMounted(() => {
  if (!root.value) return;
  width.value = root.value.clientWidth;
  watcher = new ResizeObserver(([e]) => (width.value = e.contentRect.width));
  watcher.observe(root.value);
});
onBeforeUnmount(() => watcher?.disconnect());
const wide = computed(() => width.value >= 800);

const detail = computed(() => (store.detail?.id === props.roam.id ? store.detail : null));
const logs = computed(() => detail.value?.log || []);
const sentCount = computed(() => logs.value.filter((l) => l.state === 'sent').length);
const failCount = computed(() => logs.value.filter((l) => l.state !== 'sent').length);

const matched = computed(() => {
  const q = foldText(search.value.trim());
  return logs.value.filter((l) => {
    if (filter.value === 'sent' && l.state !== 'sent') return false;
    if (filter.value === 'failed' && l.state === 'sent') return false;
    if (!q) return true;
    return foldText(
      `${l.groupName} ${l.authorName} ${l.actorName} ${l.snippet} ${l.error}`
    ).includes(q);
  });
});

function rowSummary(l: GroupRoamLog): string {
  const parts: string[] = [];
  if (l.state === 'sent') {
    parts.push(`Đã làm ${shortClock(l.at)}`);
    if (l.reacted) parts.push(`đã thả ${reactionLabel(l.reacted)}`);
    if (l.note) parts.push(l.note);
  } else if (l.state === 'unsure') {
    parts.push(`${l.error}. Không tự gửi lại để tránh trùng`);
  } else {
    parts.push(l.error || 'Gửi lỗi');
  }
  parts.push(l.actorName);
  return parts.join(', ');
}

const statusLine = computed(() => {
  const r = props.roam;
  const hrs = `${r.fromHour}h tới ${r.toHour}h (giờ VN)`;
  if (r.state === 'paused') return `Đang tạm dừng, khung giờ ${hrs}, hôm nay ${r.todaySent} lượt`;
  if (r.nextAt > Date.now() + 90_000) {
    return `Đang bật (${hrs}), nghỉ tới ${shortClock(r.nextAt)}, hôm nay ${r.todaySent} lượt`;
  }
  return `Đang bật (${hrs}), hôm nay đã làm ${r.todaySent} lượt`;
});

async function act(action: 'pause' | 'resume' | 'delete'): Promise<void> {
  if (action === 'delete') {
    const ok = await confirm.ask({
      title: 'Xoá lượt dạo nhóm này?',
      message: 'Điện thoại sẽ ngừng theo dõi các nhóm trong lượt này và xoá nhật ký của lượt.',
      confirmText: 'Xoá',
      variant: 'danger',
    });
    if (!ok) return;
  }
  if ((await store.control(props.roam.id, action)) && action === 'delete') emit('back');
}

const menu = computed<MoreItem[]>(() => [
  ...(wide.value
    ? []
    : [{ label: 'Thông tin và từng nick', icon: Users, run: () => (infoOpen.value = true) }]),
  { label: 'Sửa cấu hình', icon: Pencil, run: () => emit('edit') },
  { label: 'Xoá lượt dạo', icon: Trash2, run: () => void act('delete') },
]);
</script>

<template>
  <div ref="root" class="relative flex min-h-0 flex-1">
    <div class="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto p-3 lg:p-4">
      <section :aria-label="roam.name" class="rounded-2xl bg-[#17212b] px-4 py-3">
        <div class="flex items-center gap-3">
          <button
            type="button"
            class="icon-btn -ml-2"
            aria-label="Quay lại danh sách"
            title="Quay lại danh sách"
            @click="emit('back')"
          >
            <ArrowLeft class="h-5 w-5" />
          </button>
          <span
            v-if="width >= 520"
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white"
            :class="roam.state === 'running' ? 'bg-[#23784a]' : 'bg-[#8a5d10]'"
          >
            <Repeat v-if="roam.state === 'running'" class="h-5 w-5" />
            <Pause v-else class="h-5 w-5" />
          </span>
          <div class="min-w-0 flex-1">
            <h2 class="truncate text-[15px] font-bold text-white">{{ roam.name }}</h2>
            <p class="text-[13px] leading-snug text-[#93a3b4]">{{ statusLine }}</p>
          </div>
          <button
            v-if="roam.state === 'running'"
            type="button"
            class="pbtn"
            :disabled="store.acting"
            aria-label="Tạm dừng"
            @click="act('pause')"
          >
            <Pause class="h-4 w-4" /> <template v-if="width >= 440">Tạm dừng</template>
          </button>
          <button
            v-else
            type="button"
            class="pbtn is-main"
            :disabled="store.acting"
            @click="act('resume')"
          >
            <Play class="h-4 w-4" /> Chạy tiếp
          </button>
          <span class="-mr-2"><MoreMenu :items="menu" label="Tuỳ chọn" /></span>
        </div>
        <p
          v-if="roam.reason || Object.keys(roam.stopped).length"
          class="mt-2 text-[13px] break-words text-[#ffc857]"
        >
          {{ roam.reason || Object.values(roam.stopped).join(' ') }}
        </p>
      </section>

      <div role="group" aria-label="Thống kê nhật ký" class="grid grid-cols-3 gap-2 lg:gap-3">
        <button
          type="button"
          class="min-w-0 cursor-pointer rounded-[14px] px-3.5 py-2.5 text-left"
          :class="filter === 'sent' ? 'bg-(--chat-own)' : 'bg-[#17212b] hover:bg-[#1c2834]'"
          @click="filter = filter === 'sent' ? 'all' : 'sent'"
        >
          <span class="block text-2xl leading-tight font-bold text-[#4dcd7e] tabular-nums">
            {{ sentCount }}
          </span>
          <span class="block truncate text-[13px] text-[#93a3b4]">Thành công</span>
        </button>
        <button
          type="button"
          class="min-w-0 cursor-pointer rounded-[14px] px-3.5 py-2.5 text-left"
          :class="filter === 'failed' ? 'bg-(--chat-own)' : 'bg-[#17212b] hover:bg-[#1c2834]'"
          @click="filter = filter === 'failed' ? 'all' : 'failed'"
        >
          <span
            class="block text-2xl leading-tight font-bold tabular-nums"
            :class="failCount ? 'text-[#ff8a7a]' : 'text-white'"
          >
            {{ failCount }}
          </span>
          <span class="block truncate text-[13px] text-[#93a3b4]">Lỗi</span>
        </button>
        <div class="min-w-0 rounded-[14px] bg-[#17212b] px-3.5 py-2.5">
          <span class="block text-2xl leading-tight font-bold text-white tabular-nums">
            {{ roam.todaySent }}
          </span>
          <span class="block truncate text-[13px] text-[#93a3b4]">Hôm nay</span>
        </div>
      </div>

      <label
        v-if="logs.length > 8"
        class="flex h-[40px] items-center gap-2.5 rounded-full bg-[#17212b] px-3.5 ring-(--chat-accent) focus-within:ring-1"
      >
        <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
        <input
          v-model="search"
          type="search"
          placeholder="Tìm nhóm, người đăng, nick hoặc lỗi"
          aria-label="Tìm trong nhật ký"
          class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px]"
        />
      </label>

      <ul class="space-y-2" style="--av: 38px">
        <li
          v-for="l in matched.slice(0, limit)"
          :key="l.id"
          class="flex items-start gap-3 rounded-[14px] bg-[#17212b] px-3.5 py-2.5"
        >
          <ActorFace :actor="l.actor" :name="l.actorName" size="rail" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-[14px] font-bold text-white">
              {{ l.groupName }}
              <span v-if="l.authorName" class="font-normal text-xs text-[#93a3b4]">
                của {{ l.authorName }}
              </span>
            </p>
            <p v-if="l.snippet" class="truncate text-xs text-[#c3cfda]">{{ l.snippet }}</p>
            <p
              class="mt-0.5 text-[12.5px] break-words"
              :class="l.state === 'sent' ? 'text-[#4dcd7e]' : 'text-[#ffb4a8]'"
            >
              {{ rowSummary(l) }}
            </p>
            <p
              v-if="l.text && l.state === 'sent'"
              class="mt-0.5 text-xs break-words text-[#93a3b4]"
            >
              Đã gửi: "{{ l.text }}"
            </p>
          </div>
          <a
            v-if="l.postUrl"
            :href="l.postUrl"
            target="_blank"
            rel="noopener"
            aria-label="Xem bài trên Facebook"
            class="pbtn shrink-0 !min-h-8 !rounded-[10px] !px-2.5 !text-xs"
          >
            <ExternalLink class="h-3.5 w-3.5" />
            <template v-if="width >= 440">Xem bài</template>
          </a>
        </li>
      </ul>
      <button v-if="matched.length > limit" type="button" class="pbtn w-full" @click="limit += 50">
        Xem thêm, còn {{ matched.length - limit }} dòng
      </button>
      <p v-if="!matched.length" class="py-12 text-center text-[#93a3b4]">
        {{ detail ? 'Chưa có nhật ký tương tác nào.' : 'Đang tải nhật ký' }}
      </p>
    </div>

    <aside
      v-if="wide"
      aria-label="Thông tin lượt dạo"
      class="flex w-[290px] shrink-0 flex-col border-l border-black/30 bg-[#17212b] xl:w-[320px]"
    >
      <h3 class="flex h-[47px] shrink-0 items-center px-4 font-bold text-white">
        Thông tin lượt dạo
      </h3>
      <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4">
        <div class="space-y-1.5 text-[13px] text-[#c3cfda]">
          <p>
            <span class="text-[#93a3b4]">Nghỉ:</span> {{ roam.minMin }} tới {{ roam.maxMin }} phút
          </p>
          <p>
            <span class="text-[#93a3b4]">Giới hạn:</span> {{ roam.perDay }}/nick,
            {{ roam.perGroup }}/nhóm
          </p>
          <p>
            <span class="text-[#93a3b4]">Khung giờ:</span> {{ roam.fromHour }}h tới
            {{ roam.toHour }}h (VN)
          </p>
          <p v-if="roam.filter.include.length">
            <span class="text-[#93a3b4]">Từ khoá:</span> {{ roam.filter.include.join(', ') }}
          </p>
        </div>
        <div>
          <h4 class="mb-2 font-bold text-white">Từng nick và Trang</h4>
          <ul class="space-y-2.5" style="--av: 34px">
            <li v-for="a in roam.actors" :key="a.key" class="flex items-start gap-2.5">
              <ActorFace :actor="a.key" :name="a.name" size="rail" />
              <div class="min-w-0 flex-1">
                <p class="truncate font-semibold text-white">{{ a.name }}</p>
                <p class="text-xs text-[#93a3b4]">{{ a.groups.length }} nhóm</p>
                <p v-if="roam.stopped[a.key]" class="mt-0.5 text-xs break-words text-[#ffc857]">
                  {{ roam.stopped[a.key] }}
                </p>
              </div>
            </li>
          </ul>
        </div>
      </div>
    </aside>

    <SidePanel
      v-else-if="infoOpen"
      title="Thông tin lượt dạo"
      :sub="roam.name"
      @close="infoOpen = false"
    >
      <div class="space-y-4">
        <div class="space-y-1.5 text-[13px] text-[#c3cfda]">
          <p>
            <span class="text-[#93a3b4]">Nghỉ:</span> {{ roam.minMin }} tới {{ roam.maxMin }} phút
          </p>
          <p>
            <span class="text-[#93a3b4]">Giới hạn:</span> {{ roam.perDay }}/nick,
            {{ roam.perGroup }}/nhóm
          </p>
          <p>
            <span class="text-[#93a3b4]">Khung giờ:</span> {{ roam.fromHour }}h tới
            {{ roam.toHour }}h (VN)
          </p>
        </div>
        <ul class="space-y-2.5" style="--av: 36px">
          <li v-for="a in roam.actors" :key="a.key" class="flex items-start gap-2.5">
            <ActorFace :actor="a.key" :name="a.name" size="rail" />
            <div class="min-w-0 flex-1">
              <p class="truncate font-semibold text-white">{{ a.name }}</p>
              <p class="text-xs text-[#93a3b4]">{{ a.groups.length }} nhóm</p>
              <p v-if="roam.stopped[a.key]" class="mt-0.5 text-xs break-words text-[#ffc857]">
                {{ roam.stopped[a.key] }}
              </p>
            </div>
          </li>
        </ul>
      </div>
    </SidePanel>
  </div>
</template>
