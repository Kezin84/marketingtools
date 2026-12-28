<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, ExternalLink, SkipForward, Timer } from 'lucide-vue-next';
import FacebookShare from '@/components/facebook/FacebookShare.vue';
import PostBadge from '@/components/facebook/groupposts/PostBadge.vue';
import { useGroupPostsStore } from '@/stores/groupPosts';
import { useGroupShareStore } from '@/stores/groupShare';
import { jobName, type GroupJob, type GroupRunDetail } from '@/utils/groupRunApi';
import { shortClock } from '@/utils/restTime';

/** Một lượt tự bấm: chép chữ, mở đúng nhóm, đăng xong thì đánh dấu. */
const props = defineProps<{ run: GroupRunDetail; job: GroupJob; now: number }>();
const emit = defineEmits<{ done: [] }>();
const store = useGroupPostsStore();
const share = useGroupShareStore();

const groups = computed(() => props.job.groups.map((i) => props.run.groups[i]!));
const main = computed(() => groups.value[0]);
const actor = computed(() => props.run.actors.find((a) => a.key === props.job.actor)!);
const page = computed(() => actor.value.key.startsWith('page:'));
const who = computed(() => `${page.value ? 'Trang' : 'nick'} ${actor.value.name}`);
const wall = computed(() => props.job.kind === 'wall');
/** Link bài trên tường, để share vào nhóm */
const wallUrl = computed(() =>
  props.job.kind === 'share'
    ? props.run.jobs.find(
        (j) => j.kind === 'wall' && j.actor === props.job.actor && j.post === props.job.post
      )?.url || ''
    : ''
);
const text = computed(() => (props.job.kind === 'share' ? wallUrl.value : props.job.text));
const files = computed(() =>
  props.job.kind === 'share' ? [] : props.run.posts[props.job.post]!.files
);
const url = computed(
  () =>
    main.value?.url || `https://www.facebook.com/${page.value ? actor.value.key.slice(5) : 'me'}`
);
const steps = computed(() => {
  if (wall.value) return `Đăng bài này lên tường của ${who.value}, để Công khai.`;
  if (props.job.kind === 'share')
    return wallUrl.value
      ? `Dán link bài vào ô viết bài của nhóm rồi bấm Đăng, bằng ${who.value}.`
      : 'Bài trên tường chưa có link. Mở bài đó trên Facebook rồi share vào nhóm này.';
  return `Dán vào ô viết bài của nhóm rồi bấm Đăng, bằng ${who.value}.`;
});
const go = computed(() => {
  if (props.job.kind === 'share') return wallUrl.value ? 'Chép link và mở nhóm' : 'Mở nhóm';
  if (wall.value) return text.value ? 'Chép chữ và mở tường' : 'Mở tường';
  return text.value ? 'Chép chữ và mở nhóm' : 'Mở nhóm';
});
const rules = computed(() =>
  groups.value.flatMap((g) => {
    const r = share.groups.find((x) => x.id === g.id)?.rules;
    return r ? [{ name: g.name, text: r }] : [];
  })
);

const waiting = computed(
  () =>
    props.run.way === 'manual' && props.job.state === 'waiting' && props.run.waitUntil > props.now
);
const link = ref('');
/** Có bài phải share lại từ tường thì cần link */
const needLink = computed(() => wall.value && props.run.jobs.some((j) => j.kind === 'share'));
const linkOk = computed(() =>
  /^https:\/\/([\w-]+\.)?(facebook\.com|fb\.watch)\/.+/.test(link.value.trim())
);
async function finish(action: 'mark' | 'skip'): Promise<void> {
  if (store.acting) return;
  if (await store.control(props.run.id, action, props.job.id, link.value.trim())) emit('done');
}
</script>

<template>
  <div class="space-y-3 text-sm">
    <div class="flex items-center gap-3" style="--av: 40px">
      <PostBadge :post="job.post" big />
      <div class="min-w-0 flex-1">
        <b class="block truncate text-[15px] text-white">{{ jobName(run, job) }}</b>
        <span class="block truncate text-[13px] text-[#93a3b4]"
          >Bài {{ job.post + 1 }}, bằng {{ who }}</span
        >
      </div>
      <a
        v-if="wallUrl"
        :href="wallUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="icon-btn"
        title="Mở bài trên tường"
        aria-label="Mở bài trên tường"
      >
        <ExternalLink class="h-4.5 w-4.5" />
      </a>
    </div>

    <div v-if="waiting" class="flex flex-wrap items-center gap-3 rounded-xl bg-[#0e1621] px-3 py-3">
      <Timer class="h-5 w-5 shrink-0 text-(--chat-tick)" />
      <p class="min-w-0 flex-1 text-[#dbe7f3]" aria-live="polite">
        Nghỉ tới <b class="text-white">{{ shortClock(run.waitUntil) }}</b> rồi đăng tiếp cho giống
        người thật
      </p>
      <button
        type="button"
        class="pbtn"
        :disabled="store.acting"
        @click="store.control(run.id, 'nowait')"
      >
        Đăng luôn, không chờ
      </button>
    </div>
    <template v-else>
      <p
        v-for="r in rules"
        :key="r.name"
        class="rounded-xl bg-[#8a5d10]/30 px-3 py-2.5 text-[13px] break-words whitespace-pre-line text-[#ffd685]"
      >
        <b>Nội quy{{ groups.length > 1 ? ` ${r.name}` : '' }}:</b> {{ r.text }}
      </p>
      <p
        v-if="text"
        class="max-h-40 overflow-y-auto rounded-xl bg-[#0e1621] px-3 py-2.5 break-words whitespace-pre-line text-[#dbe7f3]"
      >
        {{ text }}
      </p>
      <div v-if="groups.length > 1" class="rounded-xl bg-[#0e1621] px-3 py-2.5">
        <p class="text-[13px] text-[#93a3b4]">
          Trước khi bấm Đăng, thêm {{ groups.length - 1 }} nhóm này để đăng cùng lúc:
        </p>
        <ol class="mt-1.5 list-decimal space-y-0.5 pl-5 text-[#dbe7f3]">
          <li v-for="g in groups.slice(1)" :key="g.id">{{ g.name }}</li>
        </ol>
      </div>
      <FacebookShare
        :key="job.id"
        :files="files"
        :text="text"
        :hint="steps"
        paste-hint="Sang Facebook rồi dán vào ô viết bài"
        :web-url="url"
        :go="go"
        no-done
      />
      <label v-if="needLink" class="block">
        <span class="mb-1.5 block text-[13px] text-[#93a3b4]"
          >Đăng xong, dán link bài vào đây để share vào nhóm</span
        >
        <input
          v-model="link"
          type="text"
          inputmode="url"
          placeholder="https://www.facebook.com/"
          class="field"
        />
      </label>
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="pbtn"
          :disabled="store.acting || (needLink && !linkOk)"
          @click="finish('mark')"
        >
          <Check class="h-4 w-4" /> Đã đăng xong
        </button>
        <button
          v-if="job.state === 'waiting'"
          type="button"
          class="pbtn"
          :disabled="store.acting"
          @click="finish('skip')"
        >
          <SkipForward class="h-4 w-4" /> Bỏ qua
        </button>
      </div>
    </template>
  </div>
</template>
