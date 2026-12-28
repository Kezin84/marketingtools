<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Camera, Loader2, RefreshCw } from 'lucide-vue-next';
import ImageEditModal from '@/components/common/ImageEditModal.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { uploadMediaFiles } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useToastStore } from '@/stores/toast';
import type { AccountDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';

const props = defineProps<{
  account: AccountDoc | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const accountsStore = useAccountsStore();
const toast = useToastStore();

const avatarInputRef = ref<HTMLInputElement | null>(null);
const firstName = ref('');
const lastName = ref('');
const username = ref('');
const bio = ref('');
const syncing = ref(false);
const saving = ref(false);
const uploadingAvatar = ref(false);

// Image Editor before uploading new profile avatar
const editorOpen = ref(false);
const editorImageUrl = ref('');
const editorFileName = ref('avatar.jpg');

const maxBioLength = computed(() => (props.account?.isPremium ? 140 : 70));

function hydrateFromAccount(acc: AccountDoc | null) {
  if (!acc) return;
  if (acc.firstName !== undefined) {
    firstName.value = acc.firstName || '';
    lastName.value = acc.lastName || '';
  } else {
    firstName.value = acc.nick || '';
    lastName.value = '';
  }
  username.value = (acc.username || '').replace(/^@+/, '');
  bio.value = acc.bio || '';
}

watch(
  () => props.account?.id,
  (id) => {
    if (!id || !props.account) return;
    hydrateFromAccount(props.account);
    if (props.account.status === 'online') {
      void handleSyncFromTelegram(true);
    }
  },
  { immediate: true }
);

async function handleSyncFromTelegram(silent = false) {
  if (!props.account) return;
  syncing.value = true;
  try {
    const res = await dispatchWorkerCommand<{
      nick?: string;
      firstName?: string;
      lastName?: string;
      username?: string;
      bio?: string;
      hasPhoto?: boolean;
      isPremium?: boolean;
      avatarUpdatedAt?: number;
    }>('sync_profile', {}, props.account.id);

    accountsStore.patchAccountLocal(props.account.id, {
      nick: res.nick || props.account.nick,
      firstName: res.firstName ?? '',
      lastName: res.lastName ?? '',
      username: res.username ?? '',
      bio: res.bio ?? '',
      hasPhoto: res.hasPhoto,
      isPremium: res.isPremium,
      avatarUpdatedAt: res.avatarUpdatedAt ?? Date.now(),
    });
    firstName.value = res.firstName ?? '';
    lastName.value = res.lastName ?? '';
    username.value = (res.username || '').replace(/^@+/, '');
    bio.value = res.bio ?? '';

    if (!silent) {
      toast.success('Đã đồng bộ tên, @username, tiểu sử và ảnh đại diện từ Telegram!');
    }
  } catch (err) {
    if (!silent) toast.error((err as Error).message);
  } finally {
    syncing.value = false;
  }
}

async function handleSaveProfile() {
  if (!props.account) return;
  if (!firstName.value.trim()) {
    toast.error('Tên (First Name) không được để trống.');
    return;
  }
  saving.value = true;
  try {
    const res = await dispatchWorkerCommand<{
      nick?: string;
      firstName?: string;
      lastName?: string;
      username?: string;
      bio?: string;
    }>(
      'update_profile',
      {
        firstName: firstName.value.trim(),
        lastName: lastName.value.trim(),
        username: username.value.trim().replace(/^@+/, ''),
        bio: bio.value.trim(),
      },
      props.account.id
    );

    accountsStore.patchAccountLocal(props.account.id, {
      nick: res.nick || [firstName.value.trim(), lastName.value.trim()].filter(Boolean).join(' '),
      firstName: res.firstName ?? firstName.value.trim(),
      lastName: res.lastName ?? lastName.value.trim(),
      username: res.username ?? username.value.trim().replace(/^@+/, ''),
      bio: res.bio ?? bio.value.trim(),
    });

    toast.success('Đã cập nhật hồ sơ nick trực tiếp lên Telegram!');
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}

function handleAvatarFilePick(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (editorImageUrl.value.startsWith('blob:')) {
    URL.revokeObjectURL(editorImageUrl.value);
  }
  editorImageUrl.value = URL.createObjectURL(file);
  editorFileName.value = file.name || 'avatar.jpg';
  editorOpen.value = true;
}

async function handleAvatarEditedSave(file: File) {
  editorOpen.value = false;
  if (!props.account) return;
  uploadingAvatar.value = true;
  try {
    const uploaded = await uploadMediaFiles([file]);
    if (uploaded.length === 0) throw new Error('Chưa tải được ảnh lên điện thoại.');
    const res = await dispatchWorkerCommand<{
      hasPhoto?: boolean;
      avatarUpdatedAt?: number;
    }>('update_avatar', { filename: uploaded[0].filename }, props.account.id);

    accountsStore.patchAccountLocal(props.account.id, {
      hasPhoto: res.hasPhoto !== false,
      avatarUpdatedAt: res.avatarUpdatedAt ?? Date.now(),
    });
    toast.success('Đã đổi ảnh đại diện trực tiếp trên Telegram!');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    uploadingAvatar.value = false;
  }
}
</script>

<template>
  <PageDialog
    v-if="account"
    title="Sửa tên, ảnh"
    sub="Đổi ở đây là đổi trên Telegram"
    @close="!editorOpen && emit('close')"
  >
    <template #actions>
      <button
        type="button"
        class="icon-btn"
        title="Lấy lại từ Telegram"
        aria-label="Lấy lại từ Telegram"
        :disabled="syncing || account.status !== 'online'"
        @click="handleSyncFromTelegram(false)"
      >
        <RefreshCw class="h-4.5 w-4.5" :class="syncing ? 'animate-spin' : ''" />
      </button>
    </template>

    <div class="flex items-center gap-4 pb-4" style="--av: 72px">
      <div class="relative shrink-0">
        <TelegramAvatar
          :account-id="account.id"
          entity-id="me"
          :has-photo="account.hasPhoto"
          :name="account.nick"
          :fallback-color="account.color"
          size="rail"
        />
        <input
          ref="avatarInputRef"
          type="file"
          accept="image/*"
          class="hidden"
          @change="handleAvatarFilePick"
        />
        <button
          type="button"
          :disabled="uploadingAvatar || account.status !== 'online'"
          class="absolute -right-1 -bottom-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-[3px] border-[#17212b] bg-(--chat-main) text-white disabled:opacity-60"
          title="Đổi ảnh đại diện"
          aria-label="Đổi ảnh đại diện"
          @click="avatarInputRef?.click()"
        >
          <Loader2 v-if="uploadingAvatar" class="h-3.5 w-3.5 animate-spin" />
          <Camera v-else class="h-3.5 w-3.5" />
        </button>
      </div>
      <div class="min-w-0 flex-1">
        <p class="truncate text-base font-bold text-white">{{ account.nick }}</p>
        <p class="truncate text-[13px] text-[#93a3b4]">
          {{ account.username ? `@${account.username}` : 'Chưa đặt username' }}
        </p>
        <p class="truncate text-[13px] text-[#93a3b4]">
          {{ account.phoneMasked }}, mã số {{ account.telegramUserId || 'chưa có' }}
        </p>
      </div>
    </div>

    <form class="space-y-3.5" @submit.prevent="handleSaveProfile">
      <div class="grid grid-cols-2 gap-2.5">
        <label class="block text-[13px] text-[#93a3b4]">
          Tên
          <input
            v-model="firstName"
            type="text"
            required
            maxlength="64"
            placeholder="Ví dụ: Shop Hoa Mai"
            class="field mt-1.5"
          />
        </label>
        <label class="block text-[13px] text-[#93a3b4]">
          Họ
          <input
            v-model="lastName"
            type="text"
            maxlength="64"
            placeholder="Để trống cũng được"
            class="field mt-1.5"
          />
        </label>
      </div>
      <label class="block text-[13px] text-[#93a3b4]">
        Username
        <span class="relative mt-1.5 block">
          <span
            class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[#7f8fa0]"
            >@</span
          >
          <input
            v-model="username"
            type="text"
            maxlength="32"
            autocapitalize="off"
            spellcheck="false"
            placeholder="5 đến 32 ký tự: a-z, 0-9, _"
            class="field !pl-8"
          />
        </span>
      </label>
      <div>
        <div class="flex items-center justify-between text-[13px] text-[#93a3b4]">
          <label for="tg-bio">Giới thiệu</label>
          <span class="tabular-nums">{{ bio.length }}/{{ maxBioLength }}</span>
        </div>
        <textarea
          id="tg-bio"
          v-model="bio"
          data-spin="one"
          rows="3"
          :maxlength="maxBioLength"
          placeholder="Vài chữ về shop"
          class="field mt-1.5 resize-none"
        />
      </div>
      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" @click="emit('close')">Huỷ</button>
        <button
          type="submit"
          class="pbtn is-main"
          :disabled="saving || account.status !== 'online'"
        >
          <Loader2 v-if="saving" class="h-4 w-4 animate-spin" /> Lưu lên Telegram
        </button>
      </div>
    </form>

    <ImageEditModal
      :open="editorOpen"
      :image-url="editorImageUrl"
      :file-name="editorFileName"
      @close="editorOpen = false"
      @save="handleAvatarEditedSave"
    />
  </PageDialog>
</template>
