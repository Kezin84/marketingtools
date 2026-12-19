<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { Check, ChevronDown, Layers, Search } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import type { AccountDoc } from '@/types';

export interface AccountDropdownTopOption {
  value: string;
  label: string;
  subtitle?: string;
  badge?: string | null;
  badgeActive?: boolean;
}

const props = withDefaults(
  defineProps<{
    modelValue: string;
    placeholder?: string;
    topOption?: AccountDropdownTopOption | null;
    /** Optional badge/dot lookup per account (e.g. Auto-Reply enabled status) */
    statusByAccount?: Record<string, { label?: string; active: boolean }>;
    /** Show search filter inside dropdown */
    searchable?: boolean;
    /** Prefix shown before account name in list, e.g. "" */
    showOnlineBadge?: boolean;
  }>(),
  {
    placeholder: 'Chọn tài khoản Telegram...',
    topOption: null,
    statusByAccount: undefined,
    searchable: true,
    showOnlineBadge: false,
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void;
  (e: 'change', v: string): void;
}>();

const accountsStore = useAccountsStore();

const triggerRef = ref<HTMLButtonElement | null>(null);
const searchInputRef = ref<HTMLInputElement | null>(null);
const open = ref(false);
const search = ref('');
const menuStyle = ref<Record<string, string>>({});

const selectedAccount = computed<AccountDoc | null>(() => {
  if (props.topOption && props.modelValue === props.topOption.value) return null;
  return accountsStore.getAccountById(props.modelValue) || null;
});

const isTopSelected = computed(
  () => Boolean(props.topOption && props.modelValue === props.topOption.value)
);

const filteredAccounts = computed(() => {
  const q = search.value.trim().toLowerCase();
  const list = accountsStore.orderedAccounts;
  if (!q) return list;
  return list.filter((acc) =>
    `${acc.nick} ${acc.username || ''} ${acc.phoneMasked || ''}`.toLowerCase().includes(q)
  );
});

const showTopInFilter = computed(() => {
  if (!props.topOption) return false;
  const q = search.value.trim().toLowerCase();
  if (!q) return true;
  return `${props.topOption.label} ${props.topOption.subtitle || ''}`.toLowerCase().includes(q);
});

function updatePosition() {
  const el = triggerRef.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const desiredWidth = Math.max(rect.width, 260);
  const clampedWidth = Math.min(desiredWidth, vw - 16);
  const left = Math.max(8, Math.min(rect.left, vw - clampedWidth - 8));

  const spaceBelow = vh - rect.bottom - 12;
  const spaceAbove = rect.top - 12;
  const openUpward = spaceBelow < 260 && spaceAbove > spaceBelow;
  const maxHeight = Math.min(360, Math.max(180, openUpward ? spaceAbove : spaceBelow));

  if (openUpward) {
    menuStyle.value = {
      left: `${left}px`,
      bottom: `${vh - rect.top + 6}px`,
      width: `${clampedWidth}px`,
      maxHeight: `${maxHeight}px`,
    };
  } else {
    menuStyle.value = {
      left: `${left}px`,
      top: `${rect.bottom + 6}px`,
      width: `${clampedWidth}px`,
      maxHeight: `${maxHeight}px`,
    };
  }
}

function toggleOpen() {
  if (open.value) {
    close();
    return;
  }
  search.value = '';
  updatePosition();
  open.value = true;
  if (props.searchable && accountsStore.orderedAccounts.length >= 6) {
    void nextTick(() => searchInputRef.value?.focus());
  }
}

function close() {
  open.value = false;
  search.value = '';
}

function selectValue(val: string) {
  emit('update:modelValue', val);
  emit('change', val);
  close();
}

function handleKeydown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && open.value) {
    ev.stopPropagation();
    close();
  }
}

function handleWindowResizeOrScroll() {
  if (open.value) updatePosition();
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
  window.addEventListener('resize', handleWindowResizeOrScroll);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
  window.removeEventListener('resize', handleWindowResizeOrScroll);
});
</script>

<template>
  <div class="relative min-w-0">
    <!-- Dropdown Trigger Button -->
    <button
      ref="triggerRef"
      type="button"
      class="flex w-full items-center justify-between gap-2.5 rounded-xl border bg-slate-950 px-2.5 py-1.5 text-left text-xs transition outline-none"
      :class="
        open
          ? 'border-sky-500 ring-2 ring-sky-500/20'
          : 'border-slate-700 hover:border-slate-600'
      "
      @click="toggleOpen"
    >
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <!-- Top Option Icon (e.g. All 11 accounts / Shared Template) -->
        <template v-if="isTopSelected && topOption">
          <div class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-xs">
            <Layers class="h-3.5 w-3.5" />
          </div>
          <span class="truncate font-semibold text-slate-100">{{ topOption.label }}</span>
          <span
            v-if="topOption.badge"
            class="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
            :class="
              topOption.badgeActive
                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                : 'bg-slate-800 text-slate-400'
            "
          >
            {{ topOption.badge }}
          </span>
        </template>

        <!-- Selected Telegram Account (Real Avatar + Name + Status Dot) -->
        <template v-else-if="selectedAccount">
          <div class="relative shrink-0">
            <TelegramAvatar
              :account-id="selectedAccount.id"
              entity-id="me"
              :has-photo="selectedAccount.hasPhoto !== false"
              :name="selectedAccount.nick"
              :fallback-color="selectedAccount.color"
              size="xs"
            />
            <span
              class="absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-1 ring-slate-950"
              :class="
                selectedAccount.status === 'online'
                  ? 'bg-emerald-400'
                  : selectedAccount.status === 'connecting'
                    ? 'bg-amber-400'
                    : 'bg-slate-500'
              "
            />
          </div>
          <div class="min-w-0 flex-1">
            <span class="block truncate font-semibold text-slate-100">
              {{ selectedAccount.nick }}
            </span>
          </div>
          <span
            v-if="statusByAccount?.[selectedAccount.id]"
            class="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
            :class="
              statusByAccount[selectedAccount.id].active
                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                : 'bg-slate-800 text-slate-400'
            "
          >
            {{
              statusByAccount[selectedAccount.id].label ||
              (statusByAccount[selectedAccount.id].active ? 'Bật' : 'Tắt')
            }}
          </span>
        </template>

        <!-- Empty Placeholder -->
        <template v-else>
          <span class="truncate py-0.5 text-slate-400">{{ placeholder }}</span>
        </template>
      </div>

      <ChevronDown
        class="h-4 w-4 shrink-0 text-slate-400 transition-transform duration-150"
        :class="open ? 'rotate-180 text-sky-400' : ''"
      />
    </button>

    <!-- Teleported Floating Dropdown Menu (never clipped by modal or parent overflow) -->
    <Teleport to="body">
      <div v-if="open" class="fixed inset-0 z-[70]" @click="close">
        <div
          class="fixed flex flex-col overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-900/98 shadow-2xl backdrop-blur-md"
          :style="menuStyle"
          @click.stop
        >
          <!-- Quick Search Input -->
          <div
            v-if="searchable && accountsStore.orderedAccounts.length >= 6"
            class="shrink-0 border-b border-slate-800 p-2"
          >
            <div class="relative">
              <Search class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                ref="searchInputRef"
                v-model="search"
                type="text"
                placeholder="Tìm nhanh tên nick hoặc @username..."
                class="w-full rounded-xl border border-slate-800 bg-slate-950 py-1.5 pr-2.5 pl-8 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-sky-500"
              />
            </div>
          </div>

          <!-- Options List -->
          <div class="flex-1 space-y-0.5 overflow-y-auto p-1.5">
            <!-- Top Special Option (All / Default) -->
            <template v-if="showTopInFilter && topOption">
              <button
                type="button"
                class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition"
                :class="
                  modelValue === topOption.value
                    ? 'bg-sky-500/18 text-white ring-1 ring-inset ring-sky-500/35'
                    : 'text-slate-200 hover:bg-slate-800/80'
                "
                @click="selectValue(topOption.value)"
              >
                <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow">
                  <Layers class="h-4 w-4" />
                </div>
                <div class="min-w-0 flex-1">
                  <p class="truncate font-semibold">{{ topOption.label }}</p>
                  <p v-if="topOption.subtitle" class="truncate text-[10.5px] text-slate-400">
                    {{ topOption.subtitle }}
                  </p>
                </div>
                <span
                  v-if="topOption.badge"
                  class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                  :class="
                    topOption.badgeActive
                      ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                      : 'bg-slate-800 text-slate-400'
                  "
                >
                  {{ topOption.badge }}
                </span>
                <Check
                  v-if="modelValue === topOption.value"
                  class="h-4 w-4 shrink-0 text-sky-400"
                />
              </button>

              <div class="my-1 border-t border-slate-800/80" />
            </template>

            <p
              v-if="filteredAccounts.length === 0"
              class="py-6 text-center text-xs text-slate-500"
            >
              Không tìm thấy tài khoản khớp "{{ search }}"
            </p>

            <!-- Individual Telegram Account Rows -->
            <button
              v-for="acc in filteredAccounts"
              :key="acc.id"
              type="button"
              class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition"
              :class="
                modelValue === acc.id
                  ? 'bg-sky-500/18 text-white ring-1 ring-inset ring-sky-500/35'
                  : 'text-slate-200 hover:bg-slate-800/80'
              "
              @click="selectValue(acc.id)"
            >
              <div class="relative shrink-0">
                <TelegramAvatar
                  :account-id="acc.id"
                  entity-id="me"
                  :has-photo="acc.hasPhoto !== false"
                  :name="acc.nick"
                  :fallback-color="acc.color"
                  size="sm"
                />
                <span
                  class="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full ring-2 ring-slate-900"
                  :class="
                    acc.status === 'online'
                      ? 'bg-emerald-400'
                      : acc.status === 'connecting'
                        ? 'bg-amber-400'
                        : 'bg-slate-500'
                  "
                />
              </div>

              <div class="min-w-0 flex-1">
                <p class="truncate font-semibold leading-tight text-white">
                  {{ acc.nick }}
                </p>
                <p class="mt-0.5 truncate text-[10.5px] text-slate-400">
                  <span v-if="acc.username">@{{ acc.username }}</span>
                  <span v-else>{{ acc.status === 'online' ? 'Online' : 'Offline' }}</span>
                </p>
              </div>

              <span
                v-if="statusByAccount?.[acc.id]"
                class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                :class="
                  statusByAccount[acc.id].active
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    : 'bg-slate-800 text-slate-400'
                "
              >
                {{
                  statusByAccount[acc.id].label ||
                  (statusByAccount[acc.id].active ? 'Bật' : 'Tắt')
                }}
              </span>
              <span
                v-else-if="showOnlineBadge"
                class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                :class="
                  acc.status === 'online'
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
                "
              >
                {{ acc.status === 'online' ? 'Online' : acc.status }}
              </span>

              <Check
                v-if="modelValue === acc.id"
                class="h-4 w-4 shrink-0 text-sky-400"
              />
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
