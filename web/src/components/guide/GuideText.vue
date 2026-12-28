<script setup lang="ts">
import { computed } from 'vue';

/** Chữ có **đậm**, `lệnh` và [chữ](đường dẫn). Không dùng v-html. */
const props = defineProps<{ text: string }>();

interface Piece {
  kind: 'text' | 'bold' | 'code' | 'page' | 'link';
  text: string;
  to: string;
}
const pieces = computed<Piece[]>(() => {
  const out: Piece[] = [];
  let at = 0;
  for (const m of props.text.matchAll(/\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)/g)) {
    if (m.index > at) out.push({ kind: 'text', text: props.text.slice(at, m.index), to: '' });
    if (m[1]) out.push({ kind: 'bold', text: m[1], to: '' });
    else if (m[2]) out.push({ kind: 'code', text: m[2], to: '' });
    else out.push({ kind: m[4].startsWith('/') ? 'page' : 'link', text: m[3], to: m[4] });
    at = m.index + m[0].length;
  }
  if (at < props.text.length) out.push({ kind: 'text', text: props.text.slice(at), to: '' });
  return out;
});
const link = 'font-semibold text-(--chat-tick) underline-offset-2 hover:underline';
</script>

<template>
  <span class="break-words"
    ><template v-for="(p, i) in pieces" :key="i"
      ><b v-if="p.kind === 'bold'" class="font-semibold text-white">{{ p.text }}</b
      ><code
        v-else-if="p.kind === 'code'"
        class="rounded bg-[#0e1621] px-1.5 py-0.5 text-[0.9em] break-all text-slate-100"
        >{{ p.text }}</code
      ><RouterLink v-else-if="p.kind === 'page'" :to="p.to" :class="link">{{ p.text }}</RouterLink
      ><a
        v-else-if="p.kind === 'link'"
        :href="p.to"
        target="_blank"
        rel="noopener noreferrer"
        :class="link"
        >{{ p.text }}</a
      ><template v-else>{{ p.text }}</template></template
    ></span
  >
</template>
