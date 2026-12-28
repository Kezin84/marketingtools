<script setup lang="ts">
import { Download, Loader2 } from 'lucide-vue-next';
import AccountAvatar from '@/components/facebook/AccountAvatar.vue';
import PageManagerSelect from '@/components/facebook/PageManagerSelect.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { useGroupShareStore } from '@/stores/groupShare';
import { useGroupShareDraftStore } from '@/stores/groupShareDraft';

/** Đọc các nhóm mà từng nick, từng Trang đang tham gia */
const emit = defineEmits<{ close: []; add: [] }>();
const share = useGroupShareStore();
const draft = useGroupShareDraftStore();
</script>

<template>
  <SidePanel
    title="Lấy nhóm từ Facebook"
    sub="Nhóm mà từng acc đang ở trong"
    @close="emit('close')"
  >
    <p v-if="!draft.allAccs.length" class="py-10 text-center text-[#93a3b4]">
      Chưa có nick hay Trang nào.
    </p>
    <ul class="-mx-2 space-y-1">
      <li v-for="a in draft.allAccs" :key="a.id" class="rounded-xl px-2.5 py-2.5">
        <div class="flex items-center gap-3">
          <AccountAvatar :option="a.option" />
          <div class="min-w-0 flex-1">
            <p class="truncate font-semibold text-white">{{ a.option.name }}</p>
            <p class="truncate text-[13px] text-[#93a3b4]">
              {{
                draft.importing === a.id
                  ? 'Đang đọc, có thể mất 2 phút'
                  : `${a.page ? 'Trang' : 'Nick'}, đã có ${draft.groupCount(a.id)} nhóm`
              }}
            </p>
          </div>
          <button
            type="button"
            class="chip"
            :disabled="Boolean(draft.importing) || !share.ready || !draft.readerOf(a)"
            :aria-label="`Lấy nhóm của ${a.option.name}`"
            @click="draft.importGroups(a)"
          >
            <Loader2 v-if="draft.importing === a.id" class="h-3.5 w-3.5 animate-spin" />
            <Download v-else class="h-3.5 w-3.5" />
            {{ draft.importing === a.id ? 'Đang lấy' : 'Lấy nhóm' }}
          </button>
        </div>
        <div v-if="a.page && draft.cookieNicks.length" class="mt-2.5">
          <p class="mb-1.5 text-[13px] text-[#93a3b4]">Đọc bằng nick quản lý Trang này</p>
          <PageManagerSelect
            :model-value="draft.readerOf(a)"
            :page-id="a.id"
            :page-name="a.option.name"
            :disabled="Boolean(draft.importing)"
            @update:model-value="draft.setAdmin(a.id, $event)"
          />
        </div>
        <p v-if="!draft.readerOf(a)" class="mt-1.5 text-[13px] text-[#ffc857]">
          {{
            a.page
              ? 'Cần một nick quản lý Trang đã có cookie mới lấy nhóm được.'
              : 'Nick này chưa có cookie nên không lấy nhóm được.'
          }}
          Vẫn thêm nhóm bằng tay được.
        </p>
      </li>
    </ul>
    <template #foot>
      <div class="flex gap-2">
        <button type="button" class="pbtn flex-1" @click="emit('add')">Thêm bằng tay</button>
        <button type="button" class="pbtn is-main flex-1" @click="emit('close')">Xong</button>
      </div>
    </template>
  </SidePanel>
</template>
