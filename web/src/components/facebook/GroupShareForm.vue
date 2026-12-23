<script setup lang="ts">
import { Trash2 } from 'lucide-vue-next';
import type { ShareGroup } from '@/stores/groupShare';

/** Thêm hoặc sửa một nhóm trong danh sách. */
defineProps<{ saving: boolean; identities: string[]; removable?: boolean }>();
const group = defineModel<ShareGroup>({ required: true });
defineEmits<{ save: []; cancel: []; remove: [] }>();

const label = 'mb-1.5 block text-xs font-medium text-slate-300';
const input =
  'w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm';
const btn =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition disabled:opacity-50';
</script>

<template>
  <form class="space-y-3 rounded-xl border border-slate-700 bg-slate-900 p-3" @submit.prevent="$emit('save')">
    <div>
      <label for="group-name" :class="label">Tên nhóm</label>
      <input id="group-name" v-model="group.name" type="text" :class="input" />
    </div>
    <div>
      <label for="group-url" :class="label">Link nhóm</label>
      <input id="group-url" v-model="group.url" type="text" inputmode="url" placeholder="facebook.com/groups/..." :class="input" />
    </div>
    <div>
      <label for="group-identity" :class="label">Hay đăng bằng acc nào</label>
      <input id="group-identity" v-model="group.identity" type="text" list="share-identities" placeholder="Tên nick hoặc Trang" :class="input" />
      <datalist id="share-identities"><option v-for="i in identities" :key="i" :value="i" /></datalist>
    </div>
    <div>
      <label for="group-days" :class="label">Mấy ngày mới đăng lại một lần (0 là không giới hạn)</label>
      <input id="group-days" v-model.number="group.everyDays" type="number" min="0" max="90" :class="[input, '!w-24']" />
    </div>
    <div>
      <label for="group-rules" :class="label">Nội quy cần nhớ</label>
      <textarea id="group-rules" v-model="group.rules" rows="2" :class="input" />
    </div>
    <div class="flex flex-wrap gap-2">
      <button type="submit" :disabled="saving" :class="[btn, 'bg-blue-600 text-white hover:bg-blue-500']">Lưu nhóm</button>
      <button type="button" :class="[btn, 'text-slate-300 hover:bg-slate-800']" @click="$emit('cancel')">Hủy</button>
      <button v-if="removable" type="button" :class="[btn, 'ml-auto text-rose-300 hover:bg-rose-500/10']" @click="$emit('remove')">
        <Trash2 class="h-4 w-4" />Bỏ nhóm
      </button>
    </div>
  </form>
</template>
