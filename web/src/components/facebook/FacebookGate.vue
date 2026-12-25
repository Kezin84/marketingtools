<script setup lang="ts">
import { computed, ref } from 'vue';
import { Facebook, Loader2 } from 'lucide-vue-next';
import { useFacebookStore } from '@/stores/facebook';
import { useToastStore } from '@/stores/toast';

/** Chỉ hiện nội dung bên trong khi Facebook đã sẵn sàng, chưa thì nói rõ còn thiếu gì. */
const props = defineProps<{
  need?: 'post' | 'comment';
  /** Không cần Trang vẫn dùng được, ví dụ hộp thư đang có nick cá nhân */
  skip?: boolean;
}>();

const fb = useFacebookStore();
const toast = useToastStore();
const opening = ref(false);

interface Notice {
  title: string;
  text: string;
  action?: 'pages' | 'retry' | 'grant';
}

const notice = computed<Notice | null>(() => {
  if (props.skip) return null;
  if (fb.loadState === 'outdated') {
    return {
      title: 'Worker trên điện thoại chưa có phần Facebook',
      text: 'Cập nhật worker lên bản mới rồi mở lại trang này.',
      action: 'retry',
    };
  }
  if (fb.loadState === 'error') {
    return { title: 'Chưa tải được', text: fb.loadError, action: 'retry' };
  }
  if (!fb.status) return { title: 'Đang tải...', text: '' };
  if (!fb.status.connected) {
    return {
      title: 'Chưa kết nối Facebook',
      text: 'Đăng nhập một nick Facebook để lấy các Trang mà nick đó quản lý.',
      action: 'pages',
    };
  }
  if (fb.status.needsReconnect) {
    return {
      title: 'Facebook đã hủy phiên kết nối',
      text: 'Đăng nhập lại để dùng tiếp.',
      action: 'pages',
    };
  }
  if (fb.enabledPages.length === 0) {
    return {
      title: 'Chưa bật Trang nào',
      text: 'Chọn những Trang muốn dùng trong SUPER SONAI.',
      action: 'pages',
    };
  }
  if (!props.need) return null;
  if (fb.postsOutdated) {
    return {
      title: 'Worker trên điện thoại chưa có phần này',
      text: 'Cài bản worker mới rồi bấm Thử lại.',
      action: 'retry',
    };
  }
  if (props.need === 'post' ? !fb.status.canPost : !fb.status.canComment) {
    return {
      title: props.need === 'post' ? 'Chưa có quyền đăng bài' : 'Chưa có quyền xem bình luận',
      text: 'Đăng nhập lại một lần để cho thêm quyền đăng bài và bình luận. Khi Facebook hỏi, giữ bật tất cả các mục và các Trang đang dùng.',
      action: 'grant',
    };
  }
  return null;
});

async function grant(): Promise<void> {
  opening.value = true;
  try {
    await fb.openLogin(true);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    opening.value = false;
  }
}
</script>

<template>
  <div
    v-if="notice"
    class="flex h-full flex-col items-center justify-center gap-3 overflow-y-auto p-6 text-center"
  >
    <Facebook class="h-10 w-10 text-blue-400" />
    <h1 class="text-base font-bold text-white">{{ notice.title }}</h1>
    <p class="max-w-md text-sm text-slate-400">{{ notice.text }}</p>
    <RouterLink
      v-if="notice.action === 'pages'"
      to="/facebook/pages"
      class="mt-1 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500"
    >
      Mở Trang &amp; kết nối
    </RouterLink>
    <button
      v-else-if="notice.action === 'grant'"
      type="button"
      :disabled="opening"
      class="mt-1 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
      @click="grant"
    >
      <Loader2 v-if="opening" class="h-4 w-4 animate-spin" />
      <Facebook v-else class="h-4 w-4" />
      Cấp quyền trên Facebook
    </button>
    <button
      v-else-if="notice.action === 'retry'"
      type="button"
      class="mt-1 rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-200 hover:bg-slate-800"
      @click="fb.loadStatus()"
    >
      Thử lại
    </button>
    <slot name="extra" />
  </div>
  <slot v-else />
</template>
