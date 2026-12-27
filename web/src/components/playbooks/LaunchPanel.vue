<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { Loader2, Play } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import ListRow from '@/components/page/ListRow.vue';
import NickTick from '@/components/page/NickTick.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useAccountsStore } from '@/stores/accounts';
import { usePlaybooksStore } from '@/stores/playbooks';
import { useToastStore } from '@/stores/toast';
import type { PlaybookRunDoc, PlaybookTemplateDoc } from '@/types';
import { telegramNickState } from '@/utils/nickState';
import { nicksInside, sayScope, usesLastPost } from '@/utils/playbooks';

/** Chọn nick rồi cho chuỗi việc chạy */
const props = defineProps<{ tpl: PlaybookTemplateDoc }>();
const emit = defineEmits<{ close: []; started: [runs: PlaybookRunDoc[]] }>();
const accounts = useAccountsStore();
const store = usePlaybooksStore();
const toast = useToastStore();

const inside = nicksInside(props.tpl, new Set(accounts.orderedAccounts.map((a) => a.id)));
const live = accounts.onlineAccounts.map((a) => a.id);
const onlyInside = props.tpl.steps.every((s) => s.accountScopeMode === 'include');
const picked = ref<string[]>(
  inside.length && onlyInside ? inside : [...new Set([...live, ...inside])]
);
const f = reactive({
  min: props.tpl.defaultAccountStaggerMinSec || 60,
  max: props.tpl.defaultAccountStaggerMaxSec || 180,
  from: props.tpl.activeHourStart ?? 8,
  to: props.tpl.activeHourEnd ?? 22,
  mix: true,
  now: true,
});
const busy = ref(false);
const flip = (id: string): void => {
  picked.value = picked.value.includes(id)
    ? picked.value.filter((x) => x !== id)
    : [...picked.value, id];
};
const nameOf = (id: string): string => accounts.getAccountById(id)?.nick || 'nick đã xoá';
const roles = computed(() =>
  props.tpl.steps
    .map((s, i) => ({
      id: s.id,
      text: `Việc ${i + 1}, ${s.title}`,
      who: [sayScope(s, nameOf), usesLastPost(s) ? 'chờ bài vừa đăng' : ''].filter(Boolean),
    }))
    .filter((x) => x.who.length)
);
async function go(): Promise<void> {
  busy.value = true;
  try {
    const min = Math.max(15, Number(f.min) || 60);
    const runs = await store.launchRuns({
      templateId: props.tpl.id,
      accountIds: picked.value,
      accountStaggerMinSec: min,
      accountStaggerMaxSec: Math.max(min, Number(f.max) || 180),
      activeHourStart: f.from,
      activeHourEnd: f.to,
      shuffleAccounts: f.mix,
      startImmediately: f.now,
    });
    toast.success(`${runs.length} nick đang bắt đầu.`);
    emit('started', runs);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <SidePanel :title="`Chạy ${tpl.name}`" :sub="`${tpl.steps.length} việc`" @close="emit('close')">
    <div class="space-y-5">
      <section v-if="roles.length" class="rounded-xl bg-white/5 px-3.5 py-3 text-[13px]">
        <p v-for="r in roles" :key="r.id" class="py-0.5">
          {{ r.text }}: <span class="text-slate-400">{{ r.who.join(', ') }}</span>
        </p>
        <p class="mt-1.5 text-slate-400">Nick không có phần ở việc nào thì tự qua việc sau.</p>
      </section>

      <section>
        <h4 class="mb-2 font-semibold text-white">Nick nào chạy, đang chọn {{ picked.length }}</h4>
        <div class="mb-1.5 flex flex-wrap gap-1.5">
          <button type="button" class="chip" @click="picked = [...live]">
            Chọn nick đang chạy
          </button>
          <button v-if="inside.length" type="button" class="chip" @click="picked = [...inside]">
            {{ inside.length }} nick có trong chuỗi
          </button>
          <button type="button" class="chip" :disabled="!picked.length" @click="picked = []">
            Bỏ chọn hết
          </button>
        </div>
        <div class="-mx-2">
          <ListRow
            v-for="a in accounts.orderedAccounts"
            :key="a.id"
            :title="a.nick"
            :sub="
              telegramNickState(a).off ? telegramNickState(a).sub : a.isPremium ? 'Premium' : ''
            "
            :sub-tone="telegramNickState(a).off ? 'bad' : 'dim'"
            @click="flip(a.id)"
          >
            <template #lead>
              <TelegramAvatar
                :account-id="a.id"
                entity-id="me"
                :has-photo="a.hasPhoto"
                :name="a.nick"
                :fallback-color="a.color"
                size="rail"
              />
            </template>
            <template #end>
              <NickTick :on="picked.includes(a.id)" :label="`Chọn ${a.nick}`" @flip="flip(a.id)" />
            </template>
          </ListRow>
        </div>
      </section>

      <section class="space-y-3">
        <h4 class="font-semibold text-white">Các nick bắt đầu cách nhau</h4>
        <div class="grid grid-cols-2 gap-3">
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Ít nhất (giây)</span>
            <input v-model.number="f.min" type="number" min="15" class="field" />
          </label>
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Nhiều nhất (giây)</span>
            <input v-model.number="f.max" type="number" min="15" class="field" />
          </label>
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Chỉ làm từ (giờ)</span>
            <input v-model.number="f.from" type="number" min="0" max="23" class="field" />
          </label>
          <label>
            <span class="mb-1.5 block text-[13px] text-slate-400">Tới (giờ)</span>
            <input v-model.number="f.to" type="number" min="1" max="24" class="field" />
          </label>
        </div>
        <div class="flex items-center justify-between gap-3">
          <span>Xáo thứ tự nick</span>
          <SwitchToggle v-model="f.mix" label="Xáo thứ tự nick" />
        </div>
        <div class="flex items-center justify-between gap-3">
          <span>Việc đầu làm luôn, không đợi khung giờ</span>
          <SwitchToggle v-model="f.now" label="Việc đầu làm luôn" />
        </div>
      </section>
    </div>
    <template #foot>
      <button
        type="button"
        class="pbtn is-main w-full"
        :disabled="busy || !picked.length"
        @click="go"
      >
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        <Play v-else class="h-4 w-4" />
        {{ picked.length ? `Chạy ${picked.length} nick` : 'Chưa chọn nick nào' }}
      </button>
    </template>
  </SidePanel>
</template>
