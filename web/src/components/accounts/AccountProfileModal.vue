<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  AtSign,
  Camera,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  User,
  X,
} from 'lucide-vue-next';
import ImageEditModal from '@/components/common/ImageEditModal.vue';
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
    if (uploaded.length === 0) throw new Error('Tải ảnh lên Worker thất bại.');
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
  <Teleport to="body">
    <div
      v-if="account"
      class="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3 backdrop-blur-xs sm:items-center sm:p-4"
      @click.self="emit('close')"
    >
      <div class="w-full max-w-md overflow-hidden rounded-3xl border border-slate-700/90 bg-slate-900 shadow-2xl sm:rounded-2xl">
        <!-- Header -->
        <div class="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div class="flex items-center gap-2">
            <User class="h-4 w-4 text-sky-400" />
            <h3 class="text-sm font-bold text-white">Hồ sơ tài khoản Telegram</h3>
          </div>
          <div class="flex items-center gap-1">
            <button
              type="button"
              :disabled="syncing || account.status !== 'online'"
              class="flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800 hover:text-sky-300 disabled:opacity-45"
              title="Đồng bộ tên, @username, tiểu sử, ảnh từ Telegram"
              @click="handleSyncFromTelegram(false)"
            >
              <RefreshCw class="h-3 w-3" :class="syncing ? 'animate-spin text-sky-400' : ''" />
              <span>Đồng bộ</span>
            </button>
            <button
              type="button"
              class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              @click="emit('close')"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </div>

        <!-- Avatar Banner -->
        <div class="flex items-center gap-4 border-b border-slate-800/80 bg-slate-950/60 px-5 py-4">
          <div class="relative shrink-0">
            <TelegramAvatar
              :account-id="account.id"
              entity-id="me"
              :has-photo="account.hasPhoto"
              :name="account.nick"
              :fallback-color="account.color"
              size="lg"
              class="!h-16 !w-16 ring-2 ring-sky-500/40"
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
              class="absolute -right-1 -bottom-1 flex h-7 w-7 items-center justify-center rounded-full bg-sky-500 text-white shadow ring-2 ring-slate-900 transition hover:bg-sky-400 disabled:opacity-50"
              title="Đổi ảnh đại diện Telegram"
              @click="avatarInputRef?.click()"
            >
              <Loader2 v-if="uploadingAvatar" class="h-3.5 w-3.5 animate-spin" />
              <Camera v-else class="h-3.5 w-3.5" />
            </button>
          </div>

          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <p class="truncate text-sm font-bold text-white">{{ account.nick }}</p>
              <Sparkles v-if="account.isPremium" class="h-3.5 w-3.5 shrink-0 text-amber-400" />
            </div>
            <p class="mt-0.5 truncate text-xs text-sky-400">
              {{ account.username ? `@${account.username}` : 'Chưa đặt @username' }}
            </p>
            <p class="mt-0.5 text-[11px] text-slate-500">
              {{ account.phoneMasked }} · ID: {{ account.telegramUserId || '—' }}
            </p>
          </div>
        </div>

        <!-- Profile Form -->
        <form class="space-y-3.5 p-5 text-xs" @submit.prevent="handleSaveProfile">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label class="mb-1 block text-[11px] font-medium text-slate-400">
                Tên (First Name) *
              </label>
              <input
                v-model="firstName"
                type="text"
                required
                maxlength="64"
                placeholder="VD: MAXIMUS"
                class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
              />
            </div>

            <div>
              <label class="mb-1 block text-[11px] font-medium text-slate-400">
                Họ (Last Name)
              </label>
              <input
                v-model="lastName"
                type="text"
                maxlength="64"
                placeholder="Tuỳ chọn"
                class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
              />
            </div>
          </div>

          <div>
            <label class="mb-1 block text-[11px] font-medium text-slate-400">
              Username (công khai trên Telegram)
            </label>
            <div class="relative">
              <AtSign class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                v-model="username"
                type="text"
                maxlength="32"
                placeholder="ten_username (5-32 ký tự a-z, 0-9, _)"
                class="w-full rounded-xl border border-slate-700 bg-slate-950 py-2 pr-3 pl-8 text-slate-100 outline-none focus:border-sky-500"
              />
            </div>
          </div>

          <div>
            <div class="mb-1 flex items-center justify-between text-[11px]">
              <label class="font-medium text-slate-400">Tiểu sử (Bio)</label>
              <span class="font-mono text-slate-500">{{ bio.length }} / {{ maxBioLength }}</span>
            </div>
            <textarea
              data-spin="one"
              v-model="bio"
              rows="3"
              :maxlength="maxBioLength"
              placeholder="Giới thiệu ngắn về shop / dịch vụ..."
              class="w-full resize-none rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            />
          </div>

          <div class="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              class="rounded-xl border border-slate-700 px-3.5 py-2 font-semibold text-slate-300 hover:bg-slate-800"
              @click="emit('close')"
            >
              Huỷ
            </button>
            <button
              type="submit"
              :disabled="saving || account.status !== 'online'"
              class="flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 font-bold text-white shadow-lg shadow-sky-500/20 hover:bg-sky-400 disabled:opacity-45"
            >
              <Loader2 v-if="saving" class="h-3.5 w-3.5 animate-spin" />
              <Save v-else class="h-3.5 w-3.5" />
              <span>Lưu lên Telegram</span>
            </button>
          </div>
        </form>
      </div>
    </div>

    <ImageEditModal
      :open="editorOpen"
      :image-url="editorImageUrl"
      :file-name="editorFileName"
      @close="editorOpen = false"
      @save="handleAvatarEditedSave"
    />
  </Teleport>
</template>
