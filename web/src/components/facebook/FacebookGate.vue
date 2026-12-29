<script setup lang="ts">
import { computed, ref } from 'vue';
import { Facebook, Loader2 } from 'lucide-vue-next';
import FacebookNote from '@/components/facebook/FacebookNote.vue';
import PageGate from '@/components/page/PageGate.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useToastStore } from '@/stores/toast';

/** Chỉ hiện nội dung bên trong khi Facebook đã sẵn sàng, chưa thì nói rõ còn thiếu gì. */
const props = defineProps<{
  need?: 'post' | 'comment';
  /** Không cần Trang vẫn dùng được, ví dụ hộp thư đang có nick cá nhân */
  skip?: boolean;
  /** Trang vẫn hiện, chỉ thêm một khung nhỏ nói vì sao chưa dùng được Trang */
  inline?: boolean;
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
      title: 'Điện thoại chưa có phần Facebook',
      text: 'Cài bản mới trên điện thoại rồi bấm Thử lại.',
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
      title: 'Facebook đã huỷ phiên kết nối',
      text: 'Đăng nhập lại để dùng tiếp.',
      action: 'pages',
    };
  }
  if (fb.apiEnabledPages.length === 0) {
    return {
      title: 'Chưa bật Trang nào kết nối API',
      text: 'Chọn và bật Trang có kết nối API trong mục Trang và kết nối.',
      action: 'pages',
    };
  }
  if (!props.need) return null;
  if (fb.postsOutdated) {
    return {
      title: 'Điện thoại chưa có phần này',
      text: 'Cài bản mới trên điện thoại rồi bấm Thử lại.',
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
  <component
    :is="inline ? FacebookNote : PageGate"
    v-if="notice"
    :loading="fb.loadState !== 'error' && !fb.status && !notice.action"
    :title="notice.title"
    :text="notice.text"
  >
    <RouterLink v-if="notice.action === 'pages'" to="/facebook/pages" class="pbtn is-main">
      Mở Trang và nick
    </RouterLink>
    <button
      v-else-if="notice.action === 'grant'"
      type="button"
      class="pbtn is-main"
      :disabled="opening"
      @click="grant"
    >
      <Loader2 v-if="opening" class="h-4 w-4 animate-spin" />
      <Facebook v-else class="h-4 w-4" />
      Cấp quyền trên Facebook
    </button>
    <button
      v-else-if="notice.action === 'retry'"
      type="button"
      class="pbtn is-main"
      @click="fb.loadStatus()"
    >
      Thử lại
    </button>
    <slot name="extra" />
  </component>
  <slot v-else />
</template>
