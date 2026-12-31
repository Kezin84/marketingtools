<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  Mic,
  Play,
  Square,
  Trash2,
} from 'lucide-vue-next';
import InfoRow from '@/components/nick/InfoRow.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import VoiceBubble from '@/components/telegram/VoiceBubble.vue';
import KorvaSetup from '@/components/voice/KorvaSetup.vue';
import TinyAsrSetup from '@/components/voice/TinyAsrSetup.vue';
import VoiceChoice from '@/components/voice/VoiceChoice.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { callWorker } from '@/utils/facebookApi';
import { foldText } from '@/utils/listChips';
import { translateApi, type TranslateMode, type TranslateSettingsView } from '@/utils/translate';
import { level, makeClip } from '@/utils/voice/clip';
import { checkKorva, korva, korvaReady, removeKorva, speak } from '@/utils/voice/korva';
import { ASR_PACKS } from '@/utils/voice/languages';
import { voicePref } from '@/utils/voice/prefs';
import {
  checkTinyAsr,
  downloadTinyAsr,
  openLiveSession,
  removeTinyAsr,
  tapAudioTrack,
  tinyasr,
  tinyasrReady,
  type LiveSession,
} from '@/utils/voice/tinyasr';

/** Bộ nghe chuyển chữ đa ngôn ngữ (TinyASR), chế độ dịch khách nước ngoài, và bộ giọng AI (KorvaTTS). */
const confirm = useConfirmStore();
const toast = useToastStore();
const sample = ref('Dạ em chào anh chị, đơn hàng 350k của mình chiều nay shop giao nhé ạ.');
const busy = ref(false);
const heard = ref<{ url: string; seconds: number; wave: string } | null>(null);

// ---- Thử nghe chuyển chữ (TinyASR) ----
const testingAsr = ref(false);
const asrTestText = ref('');
let asrSession: LiveSession | null = null;
let asrUntap: (() => void) | null = null;
let asrStream: MediaStream | null = null;

// ---- Quản lý 36 gói ngôn ngữ TinyASR (75+ ngôn ngữ) ----
const packsOpen = ref(false);
const packQuery = ref('');
const packBusy = ref('');
const installedSet = computed(() => new Set(tinyasr.packs.map((p) => p.file)));
const filteredPacks = computed(() => {
  const q = foldText(packQuery.value.trim());
  if (!q) return ASR_PACKS;
  return ASR_PACKS.filter(
    (p) =>
      foldText(p.label).includes(q) ||
      p.file.toLowerCase().includes(q) ||
      p.langs.some((l) => l.toLowerCase().includes(q))
  );
});

async function getPack(file: string): Promise<void> {
  if (packBusy.value) return;
  packBusy.value = file;
  try {
    await downloadTinyAsr(file);
    toast.success('Đã tải xong gói ngôn ngữ');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    packBusy.value = '';
  }
}

async function dropPack(file: string, label: string): Promise<void> {
  const ok = await confirm.ask({
    title: `Xoá gói ${label}?`,
    message: 'Lấy lại khoảng 35–40 MB ổ đĩa trên máy này. Khi cần vẫn tự tải lại được.',
    confirmText: 'Xoá gói',
    variant: 'danger',
  });
  if (!ok) return;
  packBusy.value = file;
  try {
    await removeTinyAsr(file);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    packBusy.value = '';
  }
}

// ---- Chế độ dịch khách nước ngoài ----
const trSettings = ref<TranslateSettingsView | null>(null);
const trBusy = ref(false);
const TR_MODES: Array<{ id: TranslateMode; name: string; desc: string }> = [
  {
    id: 'ai_fallback_free',
    name: 'AI ngữ cảnh + dự phòng miễn phí (khuyên dùng)',
    desc: 'Dịch bằng model AI đang cài để đúng văn phong bán hàng; tự chuyển dịch miễn phí nếu chưa có hoặc hết AI.',
  },
  {
    id: 'ai',
    name: 'Chỉ dùng AI ngữ cảnh',
    desc: 'Luôn dùng dàn model AI trong hệ thống, hiểu viết tắt Việt và ngữ cảnh hội thoại.',
  },
  {
    id: 'free',
    name: 'Chỉ dùng dịch nhanh miễn phí (0 đồng)',
    desc: 'Không tốn token AI, tốc độ nhanh, phù hợp đọc hiểu cơ bản.',
  },
];

async function loadTrSettings(): Promise<void> {
  try {
    trSettings.value = await translateApi.settings();
  } catch {
    trSettings.value = null;
  }
}

async function setTrMode(mode: TranslateMode): Promise<void> {
  if (trBusy.value || trSettings.value?.mode === mode) return;
  trBusy.value = true;
  try {
    trSettings.value = await translateApi.saveSettings(mode);
    toast.success('Đã lưu chế độ dịch');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    trBusy.value = false;
  }
}

// ---- Trạng thái TinyASR trên worker (AI Auto-Reply tự nghe tin thoại đa ngôn ngữ) ----
interface WorkerAsrStatus {
  enabled: boolean;
  hasWasm: boolean;
  installed: boolean;
  hasLid?: boolean;
  packs?: string[];
  downloading: boolean;
  error?: string;
  bytes: number;
  hasFfmpeg: boolean;
}
const workerAsr = ref<WorkerAsrStatus | null>(null);
const workerAsrBusy = ref(false);
let leaving = false;

async function loadWorkerAsr(): Promise<void> {
  try {
    workerAsr.value = await callWorker<WorkerAsrStatus>('voice/asr');
  } catch {
    workerAsr.value = null;
  }
}

async function toggleWorkerAsr(enabled: boolean): Promise<void> {
  workerAsrBusy.value = true;
  try {
    workerAsr.value = await callWorker<WorkerAsrStatus>('voice/asr', { action: 'toggle', enabled });
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    workerAsrBusy.value = false;
  }
}

async function installWorkerAsr(): Promise<void> {
  workerAsrBusy.value = true;
  try {
    workerAsr.value = await callWorker<WorkerAsrStatus>('voice/asr', { action: 'install' });
    // Điện thoại tải ngầm, hỏi lại từng lúc chứ không giữ một yêu cầu dài
    let misses = 0;
    while (workerAsr.value?.downloading && !leaving) {
      await new Promise((r) => setTimeout(r, 3_000));
      try {
        workerAsr.value = await callWorker<WorkerAsrStatus>('voice/asr');
        misses = 0;
      } catch (err) {
        if (++misses >= 5) throw err;
      }
    }
    if (leaving) return;
    if (!workerAsr.value?.installed) throw new Error(workerAsr.value?.error || 'Chưa tải được bộ nghe');
    toast.success('Đã tải xong bộ nghe trên điện thoại');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    workerAsrBusy.value = false;
  }
}

async function clearWorkerAsr(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Xoá bộ nghe trên điện thoại?',
    message: 'AI sẽ không nghe được tin thoại của khách cho tới khi bạn tải lại.',
    confirmText: 'Xoá',
    variant: 'danger',
  });
  if (!ok) return;
  workerAsrBusy.value = true;
  try {
    workerAsr.value = await callWorker<WorkerAsrStatus>('voice/asr', { action: 'remove' });
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    workerAsrBusy.value = false;
  }
}

async function listen(): Promise<void> {
  busy.value = true;
  try {
    const { voice, speed } = voicePref();
    const clip = await makeClip(level(await speak(sample.value, voice, speed)), 'ogg');
    if (heard.value) URL.revokeObjectURL(heard.value.url);
    heard.value = { url: URL.createObjectURL(clip.file), seconds: clip.ms / 1000, wave: clip.wave };
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

async function remove(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Xoá bộ giọng khỏi máy này?',
    message: 'Lấy lại khoảng 400 MB ổ đĩa. Muốn dùng lại thì chọn tệp giọng một lần nữa.',
    confirmText: 'Xoá bộ giọng',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await removeKorva();
    heard.value = null;
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function toggleAsrTest(): Promise<void> {
  if (testingAsr.value) {
    testingAsr.value = false;
    asrUntap?.();
    asrUntap = null;
    asrStream?.getTracks().forEach((t) => t.stop());
    asrStream = null;
    const s = asrSession;
    asrSession = null;
    if (s) asrTestText.value = (await s.stop().catch(() => null))?.text || asrTestText.value;
    return;
  }
  asrTestText.value = '';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    asrStream = stream;
    asrSession = await openLiveSession({
      lang: 'vi',
      onUpdate: (u) => {
        asrTestText.value = u.text;
      },
    });
    asrUntap = await tapAudioTrack(stream.getAudioTracks()[0], (pcm) => asrSession?.push(pcm));
    testingAsr.value = true;
  } catch (err) {
    asrUntap?.();
    asrUntap = null;
    asrStream?.getTracks().forEach((t) => t.stop());
    asrStream = null;
    asrSession?.cancel();
    asrSession = null;
    toast.error((err as Error).message || 'Chưa mở được micro');
  }
}

async function removeAsr(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Xoá toàn bộ bộ nghe chuyển chữ khỏi máy này?',
    message: 'Xoá tất cả gói ngôn ngữ TinyASR trên máy này. Khi cần có thể tải lại bất cứ lúc nào.',
    confirmText: 'Xoá hết',
    variant: 'danger',
  });
  if (!ok) return;
  if (testingAsr.value) await toggleAsrTest();
  try {
    await removeTinyAsr();
    asrTestText.value = '';
  } catch (err) {
    toast.error((err as Error).message);
  }
}

onMounted(() => {
  void checkKorva();
  void checkTinyAsr();
  void loadWorkerAsr();
  void loadTrSettings();
});
onBeforeUnmount(() => {
  leaving = true;
  if (testingAsr.value) {
    asrUntap?.();
    asrStream?.getTracks().forEach((t) => t.stop());
    asrSession?.cancel();
  }
});
</script>

<template>
  <div class="flex flex-col gap-4">
    <!-- Dịch khách nước ngoài -->
    <section v-if="trSettings" class="pcard settings-voice">
      <InfoRow
        title="Dịch tin nhắn khách nước ngoài (2 chiều)"
        :sub="
          trSettings.hasAiModel
            ? 'Dùng trên cả 7 nền tảng chat, tin thoại, phụ đề cuộc gọi và duyệt nháp AI.'
            : 'Chưa có model AI trong Cài đặt AI — hệ thống sẽ tự dùng chế độ dịch miễn phí cho tới khi bạn thêm model.'
        "
      >
        <template #more>
          <div class="mt-3 flex flex-col gap-2">
            <button
              v-for="m in TR_MODES"
              :key="m.id"
              type="button"
              :disabled="trBusy"
              class="flex w-full cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition"
              :class="
                trSettings.mode === m.id
                  ? 'border-(--chat-accent) bg-(--chat-accent)/15 text-white'
                  : 'border-white/10 bg-black/15 text-slate-200 hover:bg-white/5'
              "
              @click="setTrMode(m.id)"
            >
              <span
                class="mt-1 h-3.5 w-3.5 shrink-0 rounded-full border-2"
                :class="
                  trSettings.mode === m.id
                    ? 'border-(--chat-tick) bg-(--chat-tick)'
                    : 'border-slate-500'
                "
              />
              <span class="min-w-0">
                <span class="block text-sm font-semibold">{{ m.name }}</span>
                <span class="mt-0.5 block text-xs text-slate-400">{{ m.desc }}</span>
              </span>
            </button>
          </div>
        </template>
      </InfoRow>
    </section>

    <!-- Bộ nghe chuyển chữ đa ngôn ngữ (TinyASR + TinyLID) -->
    <section class="pcard settings-voice">
      <InfoRow
        title="Bộ nghe chuyển chữ đa ngôn ngữ (TinyASR)"
        :sub="
          tinyasrReady
            ? `Đã cài ${tinyasr.packs.length} gói (${Math.max(1, Math.round(tinyasr.bytes / 1_048_576))} MB) trên máy này${tinyasr.hasLid ? ' + tự nhận diện 78 ngôn ngữ' : ''}. Gặp khách nói ngôn ngữ mới sẽ tự tải gói tương ứng.`
            : 'Chuyển tin thoại khách gửi thành chữ (75 ngôn ngữ), nói ra chữ và phụ đề cuộc gọi ngay trên máy này'
        "
      >
        <button v-if="tinyasrReady" type="button" class="pbtn is-bad" @click="removeAsr">
          <Trash2 class="h-4 w-4" /> Xoá hết
        </button>
        <template v-if="tinyasr.checked && !tinyasrReady" #more>
          <TinyAsrSetup class="mt-3" />
        </template>
      </InfoRow>

      <InfoRow v-if="tinyasrReady" title="Thử nói ra chữ">
        <button
          type="button"
          class="pbtn"
          :class="testingAsr ? 'is-bad' : 'is-main'"
          @click="toggleAsrTest"
        >
          <Square v-if="testingAsr" class="h-3.5 w-3.5 fill-current" />
          <Mic v-else class="h-4 w-4" />
          {{ testingAsr ? 'Dừng nói' : 'Nói thử' }}
        </button>
        <template v-if="testingAsr || asrTestText" #more>
          <p
            class="mt-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-slate-100"
          >
            {{ asrTestText || 'Đang nghe... hãy nói một câu tiếng Việt' }}
          </p>
        </template>
      </InfoRow>

      <InfoRow
        title="Quản lý gói ngôn ngữ giọng nói (75 ngôn ngữ)"
        sub="Mặc định tự tải khi gặp khách nói tiếng đó. Bạn cũng có thể tải sẵn hoặc xoá bớt ở đây"
      >
        <button type="button" class="pbtn" @click="packsOpen = !packsOpen">
          <ChevronUp v-if="packsOpen" class="h-4 w-4" />
          <ChevronDown v-else class="h-4 w-4" />
          {{ packsOpen ? 'Thu gọn' : `Xem (${tinyasr.packs.length}/${ASR_PACKS.length})` }}
        </button>
        <template v-if="packsOpen" #more>
          <div class="mt-3 space-y-2">
            <input
              v-model="packQuery"
              type="text"
              placeholder="Tìm ngôn ngữ (Anh, Trung, Hàn, Nhật, Nga, Thái, Khmer...)"
              class="field w-full text-sm"
            />
            <div class="max-h-72 divide-y divide-white/8 overflow-y-auto rounded-xl border border-white/10 bg-black/15">
              <div
                v-for="p in filteredPacks"
                :key="p.file"
                class="flex items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div class="min-w-0">
                  <p class="truncate font-semibold text-slate-100">{{ p.label }}</p>
                  <p class="text-[11px] text-slate-400">
                    ~{{ Math.round(p.mb) }} MB · {{ p.langs.slice(0, 4).join(', ') }}
                  </p>
                </div>
                <button
                  v-if="installedSet.has(p.file)"
                  type="button"
                  class="pbtn is-bad shrink-0 py-1 text-xs"
                  :disabled="Boolean(packBusy)"
                  @click="dropPack(p.file, p.label)"
                >
                  <Trash2 class="h-3.5 w-3.5" /> Xoá
                </button>
                <button
                  v-else
                  type="button"
                  class="pbtn shrink-0 py-1 text-xs"
                  :disabled="Boolean(packBusy)"
                  @click="getPack(p.file)"
                >
                  <Loader2 v-if="packBusy === p.file" class="h-3.5 w-3.5 animate-spin" />
                  <Download v-else class="h-3.5 w-3.5" />
                  {{
                    packBusy === p.file && tinyasr.installing !== null
                      ? `${Math.floor(tinyasr.installing * 100)}%`
                      : 'Tải sẵn'
                  }}
                </button>
              </div>
            </div>
          </div>
        </template>
      </InfoRow>

      <InfoRow
        v-if="workerAsr"
        title="AI tự nghe hiểu tin thoại khách gửi (đa ngôn ngữ)"
        :sub="
          workerAsr.installed
            ? `Đã sẵn sàng trên điện thoại (${workerAsr.packs?.length || 1} gói, ${Math.max(1, Math.round(workerAsr.bytes / 1_048_576))} MB). ${
                workerAsr.hasFfmpeg
                  ? 'Hỗ trợ đủ Telegram, WhatsApp, Facebook, Zalo, Instagram.'
                  : 'Đang nghe được Telegram và WhatsApp. Muốn nghe cả Facebook, Zalo, Instagram thì mở Termux gõ: pkg install ffmpeg'
              }`
            : workerAsr.downloading
              ? `Điện thoại đang tải bộ nghe, đã được ${Math.round(workerAsr.bytes / 1_048_576)} MB. Bạn cứ dùng việc khác.`
              : 'Bấm Tải về điện thoại (khoảng 45 MB) để AI nghe được ghi âm của khách rồi trả lời đúng ý. Nên bật Wi-Fi.'
        "
      >
        <div class="flex items-center gap-2">
          <button
            v-if="!workerAsr.installed && workerAsr.enabled"
            type="button"
            class="pbtn"
            :disabled="workerAsrBusy || workerAsr.downloading"
            @click="installWorkerAsr"
          >
            <Loader2 v-if="workerAsrBusy || workerAsr.downloading" class="h-4 w-4 animate-spin" />
            <Download v-else class="h-4 w-4" />
            {{ workerAsr.downloading ? 'Đang tải' : 'Tải về điện thoại' }}
          </button>
          <button
            v-else-if="workerAsr.installed"
            type="button"
            class="pbtn is-bad"
            :disabled="workerAsrBusy"
            @click="clearWorkerAsr"
          >
            <Trash2 class="h-4 w-4" /> Xoá
          </button>
          <SwitchToggle
            :model-value="workerAsr.enabled"
            :disabled="workerAsrBusy"
            label="Bật AI tự nghe tin thoại"
            @update:model-value="toggleWorkerAsr"
          />
        </div>
      </InfoRow>
    </section>

    <!-- Bộ giọng AI Korva -->
    <section class="pcard settings-voice">
      <InfoRow
        title="Bộ giọng AI Korva"
        :sub="
          korvaReady
            ? `Đã cài ${korva.voices.length} giọng trên máy này. Chữ được đọc ngay tại đây, không gửi đi đâu`
            : 'Đọc chữ thành ghi âm để gửi cho khách'
        "
      >
        <button v-if="korvaReady" type="button" class="pbtn is-bad" @click="remove">
          <Trash2 class="h-4 w-4" /> Xoá
        </button>
        <template v-if="korva.checked && !korvaReady" #more>
          <KorvaSetup class="mt-3" />
        </template>
      </InfoRow>
      <template v-if="korvaReady">
        <InfoRow
          title="Giọng chung"
          sub="Dùng cho nick chưa chọn giọng riêng. Giọng riêng thì chọn ngay trong khung chat, nút micro"
        >
          <template #more><VoiceChoice class="mt-3" /></template>
        </InfoRow>
        <InfoRow title="Nghe thử">
          <button
            type="button"
            class="pbtn is-main"
            :disabled="busy || !sample.trim()"
            @click="listen"
          >
            <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
            <Play v-else class="h-4 w-4" /> {{ busy ? 'Đang đọc' : 'Nghe thử' }}
          </button>
          <template #more>
            <textarea
              v-model="sample"
              rows="2"
              maxlength="500"
              aria-label="Câu nghe thử"
              class="field mt-3 w-full"
            />
            <VoiceBubble
              v-if="heard"
              :key="heard.url"
              :src="heard.url"
              :duration="heard.seconds"
              :wave="heard.wave"
              autoplay
              :transcribable="false"
              class="mt-3"
            />
          </template>
        </InfoRow>
      </template>
    </section>
  </div>
</template>
