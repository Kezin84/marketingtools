<script setup lang="ts">
import { computed, ref } from 'vue';
import { House } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import ActorFace from '@/components/facebook/groupposts/ActorFace.vue';
import PostBadge from '@/components/facebook/groupposts/PostBadge.vue';
import { useGroupPostsStore } from '@/stores/groupPosts';

/** Bài nào vào nhóm nào, xếp theo từng nick và Trang */
const store = useGroupPostsStore();
const SHORT = 6;
const LONG = 200;
const opened = ref<string[]>([]);
const mode = computed(() => store.draft.mode);
const parts = computed(() =>
  store.actors.map((a) => {
    const jobs = store.jobs.filter((j) => j.actor === a.key);
    const nameOf = (id: string): string => a.groups.find((g) => g.id === id)?.name || '';
    const rows =
      mode.value === 'each'
        ? a.groups.map((g) => ({
            id: g.id,
            name: g.name,
            sub: '',
            wall: false,
            posts: store.draft.posts.map((_, i) => i),
          }))
        : jobs.map((j, i) => ({
            id: String(i),
            name: j.kind === 'wall' ? 'Lên tường trước' : nameOf(j.groups[0]!),
            sub: j.groups.length > 1 ? `kèm ${j.groups.length - 1} nhóm nữa` : '',
            wall: j.kind === 'wall',
            posts: [j.post],
          }));
    const limit = opened.value.includes(a.key) ? LONG : SHORT;
    return {
      key: a.key,
      name: a.acc.option.name,
      say: `${a.groups.length} nhóm, ${jobs.length} lượt`,
      rows: rows.slice(0, limit),
      more: rows.length - limit,
    };
  })
);
/** Lần lượt mà nhiều bài thì chỉ vẽ mấy số đầu */
const FEW = 4;
</script>

<template>
  <div class="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pb-4" style="--av: 30px">
    <p v-if="!parts.length" class="py-10 text-center text-[13px] text-[#93a3b4]">
      Chọn nhóm ở bước 1, ở đây sẽ hiện bài nào vào nhóm nào.
    </p>
    <section v-for="p in parts" :key="p.key" :aria-label="p.name" class="mb-4">
      <header class="flex items-center gap-2.5 pb-1.5">
        <ActorFace :actor="p.key" :name="p.name" size="rail" />
        <b class="min-w-0 flex-1 truncate text-white">{{ p.name }}</b>
        <span class="shrink-0 text-[13px] text-[#93a3b4]">{{ p.say }}</span>
      </header>
      <ul>
        <li v-for="r in p.rows" :key="r.id" class="flex min-h-10 items-center gap-2.5 py-1">
          <span
            v-if="r.wall"
            class="flex h-(--av) w-(--av) shrink-0 items-center justify-center rounded-full bg-[#42525f] text-white"
            ><House class="h-4 w-4"
          /></span>
          <FacebookAvatar v-else :name="r.name" size="rail" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-[13.5px] font-semibold text-[#dbe7f3]">{{
              r.name
            }}</span>
            <span v-if="r.sub" class="block truncate text-[12.5px] text-[#93a3b4]">{{
              r.sub
            }}</span>
          </span>
          <PostBadge v-for="n in r.posts.slice(0, FEW)" :key="n" :post="n" />
          <span v-if="r.posts.length > FEW" class="text-[13px] text-[#93a3b4]"
            >+{{ r.posts.length - FEW }}</span
          >
        </li>
      </ul>
      <button
        v-if="p.more > 0 && !opened.includes(p.key)"
        type="button"
        class="mt-0.5 ml-10 cursor-pointer text-[13px] text-(--chat-tick) hover:underline"
        @click="opened.push(p.key)"
      >
        và {{ p.more }} {{ mode === 'each' ? 'nhóm' : 'lượt' }} nữa
      </button>
      <p v-else-if="p.more > 0" class="ml-10 text-[13px] text-[#93a3b4]">và {{ p.more }} nữa</p>
    </section>
  </div>
</template>
