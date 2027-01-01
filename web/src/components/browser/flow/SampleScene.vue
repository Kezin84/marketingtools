<script setup lang="ts">
import { computed } from 'vue';
import {
  ArrowDown,
  Check,
  ChevronDown,
  CircleStop,
  FileText,
  Image as ImageIcon,
  Loader2,
  Send,
  Shirt,
} from 'lucide-vue-next';

/** Vẽ một khung ảnh mẫu từ các dòng mô tả trong pcStepSamples. */
const props = defineProps<{ lines: string[]; label: string }>();

interface Block {
  kind: string;
  mark: boolean;
  text: string;
  parts: Array<{ text: string; on: boolean }>;
}
const blocks = computed<Block[]>(() =>
  props.lines.map((l) => {
    const m = /^(\w+)(\*?):([\s\S]*)$/.exec(l)!;
    return {
      kind: m[1]!,
      mark: Boolean(m[2]),
      text: m[3]!,
      parts: m[3]!.split('|').map((t) => ({ text: t.replace(/^\*/, ''), on: t.startsWith('*') })),
    };
  })
);
const rows = (text: string) =>
  text.split(';').map((r) => ({ on: r.startsWith('*'), cells: r.replace(/^\*/, '').split('|') }));
</script>

<template>
  <div
    role="img"
    :aria-label="label"
    class="flex flex-col justify-center gap-2 overflow-hidden rounded-xl bg-[#e9ecf0] p-2.5 text-[13px] leading-snug text-[#26323e] select-none"
  >
    <template v-for="(b, i) in blocks" :key="i">
      <span
        v-if="b.kind === 'line'"
        class="h-2 rounded-full bg-[#c6ccd4]"
        :style="{ width: `${b.text}%` }"
      />
      <span v-else-if="b.kind === 'blank'" class="py-5 text-center text-[#5d6a77]">{{
        b.text
      }}</span>
      <span
        v-else-if="b.kind === 'url'"
        class="truncate rounded-full bg-white px-3 py-1.5"
        :class="{ ring: b.mark }"
        >{{ b.text }}</span
      >
      <b v-else-if="b.kind === 'h'" class="self-start rounded px-1" :class="{ ring: b.mark }">{{
        b.text
      }}</b>
      <span v-else-if="b.kind === 'label'" class="-mb-1 text-[#5d6a77]">{{ b.text }}</span>
      <span
        v-else-if="b.kind === 'btn'"
        class="self-start rounded-lg bg-[#1e5fa8] px-3 py-1.5 font-semibold text-white"
        :class="{ ring: b.mark }"
        >{{ b.text }}</span
      >
      <span
        v-else-if="b.kind === 'field' || b.kind === 'pick' || b.kind === 'select'"
        class="flex min-h-8 items-center rounded-lg border border-[#c6ccd4] bg-white px-2.5 py-1"
        :class="{ ring: b.mark }"
      >
        <span :class="b.kind === 'select' ? 'bg-[#2f6fb8] px-0.5 text-white' : ''">{{
          b.text
        }}</span>
        <ChevronDown v-if="b.kind === 'pick'" class="ml-auto h-4 w-4 text-[#5d6a77]" />
      </span>
      <b
        v-else-if="b.kind === 'price'"
        class="self-start rounded-md bg-white px-2 py-0.5 text-base text-[#b93324]"
        :class="{ ring: b.mark }"
        >{{ b.text }}</b
      >
      <span
        v-else-if="b.kind === 'item'"
        class="flex items-center gap-2 rounded-lg bg-white p-1.5"
        :class="{ ring: b.mark }"
      >
        <span
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#8299a8] text-white"
          ><Shirt class="h-4 w-4"
        /></span>
        <span class="min-w-0">
          <span class="block truncate">{{ b.parts[0]!.text }}</span>
          <b class="block text-[#b93324]">{{ b.parts[1]?.text }}</b>
        </span>
      </span>
      <span v-else-if="b.kind === 'post'" class="rounded-lg bg-white p-2" :class="{ ring: b.mark }">
        <b class="block">{{ b.parts[0]!.text }}</b>{{ b.parts[1]?.text }}
      </span>
      <span
        v-else-if="b.kind === 'pic'"
        class="flex h-14 items-center justify-center rounded-lg bg-[#8299a8] text-white"
        :class="{ ring: b.mark }"
        ><ImageIcon class="h-6 w-6"
      /></span>
      <b
        v-else-if="b.kind === 'shot'"
        class="self-start rounded-md border-2 border-white bg-[#fff6f4] px-3 py-1.5 text-base text-[#b93324] shadow"
        >{{ b.text }}</b
      >
      <span v-else-if="b.kind === 'keys'" class="flex items-center justify-center gap-1.5">
        <template v-for="(k, n) in b.text.split('+')" :key="k">
          <b v-if="n">+</b>
          <b class="rounded-lg bg-[#2b3d50] px-2.5 py-1.5 text-white shadow-[0_3px_0_#16222e]">{{
            k
          }}</b>
        </template>
      </span>
      <span
        v-else-if="b.kind === 'memo'"
        class="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-[#1c2a38] px-2.5 py-1.5 text-white"
      >
        <span class="rounded bg-[#2c4a66] px-1.5 font-semibold text-[#a9d9ff]">{{
          b.text.split('=')[0]
        }}</span>
        <ImageIcon v-if="b.text.endsWith('=pic')" class="h-4.5 w-4.5" />
        <b v-else class="text-[#7ee0a0]">{{ b.text.split('=')[1] }}</b>
      </span>
      <b
        v-else-if="b.kind === 'sum'"
        class="rounded-lg bg-[#1c2a38] px-3 py-2 text-center text-white"
        :class="{ ring: b.mark }"
        >{{ b.text }}</b
      >
      <span
        v-else-if="b.kind === 'table'"
        class="overflow-hidden rounded-lg bg-white"
        :class="{ ring: b.mark }"
      >
        <span
          v-for="(r, n) in rows(b.text)"
          :key="n"
          class="grid grid-cols-2 gap-2 border-b border-[#e3e7ec] px-2 py-1 last:border-0"
          :class="[n ? '' : 'bg-[#dfe4ea] font-semibold', r.on ? 'bg-[#fff0c9]' : '']"
        >
          <span v-for="(c, m) in r.cells" :key="m" class="truncate">{{ c }}</span>
        </span>
      </span>
      <span v-else-if="b.kind === 'menu'" class="overflow-hidden rounded-lg bg-white">
        <span
          v-for="(p, n) in b.parts"
          :key="n"
          class="block truncate px-2.5 py-1"
          :class="p.on ? 'bg-[#2f6fb8] font-semibold text-white' : ''"
          >{{ p.text }}</span
        >
      </span>
      <span v-else-if="b.kind === 'tabs'" class="flex gap-1">
        <span
          v-for="(p, n) in b.parts"
          :key="n"
          class="truncate rounded-t-lg px-2.5 py-1"
          :class="p.on ? 'bg-white font-semibold' : 'bg-[#cdd3da]'"
          >{{ p.text }}</span
        >
      </span>
      <span
        v-else-if="b.kind === 'check'"
        class="flex items-center gap-2 self-start rounded px-1 py-0.5"
        :class="{ ring: b.mark }"
      >
        <span
          class="flex h-5 w-5 shrink-0 items-center justify-center rounded border-2"
          :class="
            b.parts[0]!.text === 'on'
              ? 'border-[#1e5fa8] bg-[#1e5fa8] text-white'
              : 'border-[#8795a3] bg-white'
          "
          ><Check v-if="b.parts[0]!.text === 'on'" class="h-3.5 w-3.5"
        /></span>
        {{ b.parts[1]?.text }}
      </span>
      <span v-else-if="b.kind === 'cover'" class="rounded-xl bg-[#8a939d] p-3">
        <span class="block rounded-lg bg-white p-2.5 text-center">
          <b class="block">{{ b.parts[0]!.text }}</b>
          <span
            class="mt-2 inline-block rounded-md bg-[#dfe4ea] px-3 py-1"
            :class="{ ring: b.mark }"
            >{{ b.parts[1]?.text }}</span
          >
        </span>
      </span>
      <span
        v-else-if="b.kind === 'ask'"
        class="rounded-lg bg-[#8a5d10] px-3 py-2 text-center font-semibold text-white"
        :class="{ ring: b.mark }"
        >{{ b.text }}</span
      >
      <template v-else-if="b.kind === 'fork'">
        <span class="rounded-lg bg-[#1f7a45] px-3 py-1.5 font-semibold text-white">{{
          b.parts[0]!.text
        }}</span>
        <span class="rounded-lg bg-[#4b5966] px-3 py-1.5 font-semibold text-white">{{
          b.parts[1]?.text
        }}</span>
      </template>
      <span v-else class="flex items-center gap-2 font-semibold" :class="b.kind">
        <component
          :is="
            {
              wait: Loader2,
              down: ArrowDown,
              ok: Check,
              file: FileText,
              say: Send,
              stop: CircleStop,
            }[b.kind]
          "
          v-if="b.kind !== 'tag'"
          class="h-4.5 w-4.5 shrink-0"
        />
        <span class="min-w-0 break-words">{{ b.text }}</span>
      </span>
    </template>
  </div>
</template>

<style scoped>
.ring {
  outline: 3px solid #f04f3e;
  outline-offset: 2px;
  box-shadow: none;
}
.ok {
  color: #176a3a;
}
.say {
  padding: 7px 10px;
  border-radius: 12px;
  background: #cfe6fb;
  font-weight: 500;
}
.file,
.tag {
  padding: 6px 10px;
  border-radius: 8px;
  background: #fff;
}
.tag {
  align-self: flex-start;
  background: #ffe08a;
}
.stop {
  color: #a8281b;
}
</style>
