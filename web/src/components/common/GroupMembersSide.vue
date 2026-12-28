<script setup lang="ts">
import ChatSidePanel from '@/components/common/ChatSidePanel.vue';
import GroupMembers from '@/components/common/GroupMembers.vue';
import { useLayoutStore } from '@/stores/layout';
import { useMembersStore } from '@/stores/members';
import { crmConvId } from '@/utils/crmTarget';
import type { GroupPerson, GroupPlatform } from '@/utils/groupMembers';

/** Thành viên nhóm ở cột bên phải khung chat. */
defineProps<{
  platform: GroupPlatform;
  account: string;
  chat: string;
  groupName: string;
  nick: string;
  canTag: boolean;
}>();
const emit = defineEmits<{ tag: [person: GroupPerson]; profile: [person: GroupPerson] }>();

const members = useMembersStore();
const layout = useLayoutStore();
const close = (): void => {
  members.open = false;
};
/** Trên điện thoại bảng che mất ô nhắn nên tag xong thì đóng */
function tag(person: GroupPerson): void {
  if (!layout.isDesktop) close();
  emit('tag', person);
}
</script>

<template>
  <ChatSidePanel
    :open="members.open"
    label="Thành viên nhóm"
    :conv-id="crmConvId(platform, account, chat)"
    wide
    @close="close"
  >
    <GroupMembers v-bind="$props" @close="close" @tag="tag" @profile="emit('profile', $event)" />
  </ChatSidePanel>
</template>
