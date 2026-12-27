<script setup lang="ts">
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import ListRow from '@/components/page/ListRow.vue';
import NickTick from '@/components/page/NickTick.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import type { PickRow } from '@/utils/nickPicker';

/** Chọn nhiều nick, dùng khi không có cột nick (điện thoại) */
withDefaults(defineProps<{ rows: PickRow[]; picked: string[]; title?: string; ready?: string }>(), {
  title: 'Dùng nick nào',
  ready: 'Chọn nick đang chạy',
});
defineEmits<{ close: []; toggle: [id: string]; ready: []; none: [] }>();
</script>

<template>
  <SidePanel :title="title" :sub="`Đang chọn ${picked.length} nick`" @close="$emit('close')">
    <div class="mb-2 flex gap-1.5">
      <button type="button" class="chip" @click="$emit('ready')">{{ ready }}</button>
      <button type="button" class="chip" :disabled="!picked.length" @click="$emit('none')">
        Bỏ chọn hết
      </button>
    </div>
    <div class="-mx-2">
      <ListRow
        v-for="r in rows"
        :key="r.id"
        :title="r.name"
        :sub="r.sub"
        :sub-tone="r.off ? 'bad' : 'dim'"
        @click="$emit('toggle', r.id)"
      >
        <template #lead>
          <TelegramAvatar
            v-if="r.acc"
            :account-id="r.id"
            entity-id="me"
            :has-photo="r.acc.hasPhoto"
            :name="r.name"
            :fallback-color="r.acc.color"
            size="rail"
          />
          <AccountPicture v-else :src="r.src" :name="r.name" size="rail" />
        </template>
        <template #end>
          <NickTick
            :on="picked.includes(r.id)"
            :label="`Chọn ${r.name}`"
            @flip="$emit('toggle', r.id)"
          />
        </template>
      </ListRow>
    </div>
    <template #foot>
      <button type="button" class="pbtn is-main w-full" @click="$emit('close')">Xong</button>
    </template>
  </SidePanel>
</template>
