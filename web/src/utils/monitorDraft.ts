import { computed, reactive, ref, watch } from 'vue';
import {
  createDefaultAccountMonitorRule,
  normalizeMonitorSettings,
  useMonitorStore,
} from '@/stores/monitor';
import { useToastStore } from '@/stores/toast';
import type { KeywordMonitorAccountRule, KeywordMonitorSettingsDoc } from '@/types';

/** Bỏ thứ tự nick, thứ tự nhóm và giờ lưu, để chỉ báo "chưa lưu" khi nội dung khác thật */
function serialize(s: KeywordMonitorSettingsDoc): string {
  const { updatedAt: _at, byAccount, ...rest } = normalizeMonitorSettings(s);
  const rules = Object.keys(byAccount)
    .sort()
    .map((id) => [
      id,
      { ...byAccount[id], selectedChatIds: [...byAccount[id].selectedChatIds].sort() },
    ]);
  return JSON.stringify([rest, rules]);
}

/** Bản đang sửa của phần cài đặt Tìm khách trong nhóm */
export function useMonitorDraft() {
  const store = useMonitorStore();
  const toast = useToastStore();
  const draft = ref(normalizeMonitorSettings(store.settings));
  const saved = ref(serialize(store.settings));
  const saving = ref(false);
  const dirty = computed(() => serialize(draft.value) !== saved.value);

  function take(s: KeywordMonitorSettingsDoc): void {
    draft.value = normalizeMonitorSettings(s);
    saved.value = serialize(s);
  }
  // Máy khác vừa lưu thì lấy theo, trừ khi ở đây đang sửa dở
  watch(
    () => store.settings,
    (s) => !dirty.value && take(s),
    { deep: true }
  );

  const rule = (id: string): KeywordMonitorAccountRule =>
    draft.value.byAccount[id] || createDefaultAccountMonitorRule();
  function setRule(id: string, patch: Partial<KeywordMonitorAccountRule>): void {
    draft.value.byAccount = { ...draft.value.byAccount, [id]: { ...rule(id), ...patch } };
  }
  /** Chọn nhóm cho nick, nick đang tắt mà vừa thêm nhóm thì bật luôn */
  function setGroups(id: string, ids: string[]): void {
    const now = rule(id);
    const adding = ids.length > now.selectedChatIds.length;
    setRule(id, { selectedChatIds: ids, enabled: now.enabled || adding });
  }

  async function save(): Promise<void> {
    saving.value = true;
    try {
      take(await store.saveSettings(draft.value));
      toast.success('Đã lưu.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      saving.value = false;
    }
  }
  const discard = (): void => take(store.settings);

  return reactive({ draft, saving, dirty, rule, setRule, setGroups, save, discard });
}
export type MonitorDraft = ReturnType<typeof useMonitorDraft>;
