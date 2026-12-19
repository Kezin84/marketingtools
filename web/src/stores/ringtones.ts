import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import {
  Bytes,
  deleteField,
  doc,
  getDoc,
  getDocFromCache,
  onSnapshot,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '@/config/firebase';
import { useInboxStore } from '@/stores/inbox';
import {
  CUSTOM_RINGTONE_PREFIX,
  DEFAULT_RINGTONE_ID,
  getRingtone,
  isCustomRingtone,
  preloadCustomRingtone,
  setCustomRingtoneLoader,
} from '@/utils/sound';

interface CustomRingtoneMeta {
  name: string;
  seconds: number;
  createdAt: number;
}

export interface RingtoneOption {
  id: string;
  name: string;
  desc: string;
}

const MAX_CUSTOM_RINGTONES = 20;

/** Names live in one small doc; the audio of each tone has its own doc, read only when needed. */
const indexRef = () => doc(db, 'settings', 'custom_ringtones');
const audioRef = (id: string) => doc(db, 'settings', `ringtone_${id}`);

/**
 * Firestore keeps a write locally and retries it, so when the server does not answer (offline or
 * out of quota) the promise never settles. Resolves false in that case instead of hanging the UI.
 */
function settledWithin(write: Promise<unknown>, ms: number): Promise<boolean> {
  return Promise.race([
    write.then(() => true),
    new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), ms)),
  ]);
}

export const useRingtonesStore = defineStore('ringtones', () => {
  const inboxStore = useInboxStore();
  const items = ref<Record<string, CustomRingtoneMeta>>({});
  let unsub: Unsubscribe | null = null;

  const customTones = computed<RingtoneOption[]>(() =>
    Object.entries(items.value)
      .sort(([, a], [, b]) => b.createdAt - a.createdAt)
      .map(([id, m]) => ({ id, name: m.name, desc: `Chuông tự tải lên · ${m.seconds} giây` }))
  );

  const selected = computed<RingtoneOption>(() => {
    const id = inboxStore.notifSettings.ringtoneId;
    return customTones.value.find((t) => t.id === id) || getRingtone(id);
  });

  setCustomRingtoneLoader(async (id) => {
    // Audio never changes once saved, so the local copy is as good as the server's and works offline
    const cached = await getDocFromCache(audioRef(id)).catch(() => null);
    const snap = cached?.exists() ? cached : await getDoc(audioRef(id));
    const audio = snap.data()?.audio as Bytes | undefined;
    return audio ? audio.toUint8Array() : null;
  });

  // Have the chosen tone ready before the first message arrives
  watch(
    () => inboxStore.notifSettings.ringtoneId,
    (id) => {
      if (isCustomRingtone(id)) void preloadCustomRingtone(id).catch(() => undefined);
    },
    { immediate: true }
  );

  function start(): void {
    if (unsub) return;
    unsub = onSnapshot(
      indexRef(),
      (snap) => {
        items.value = (snap.data()?.items as Record<string, CustomRingtoneMeta>) || {};
      },
      (err) => console.warn('[Ringtones] Cannot load custom ringtones:', err.message)
    );
  }

  function stop(): void {
    unsub?.();
    unsub = null;
    items.value = {};
  }

  /** Saves and selects a new tone. Resolves false if the server has not confirmed it yet. */
  async function addCustom(name: string, wav: Uint8Array, seconds: number): Promise<boolean> {
    if (customTones.value.length >= MAX_CUSTOM_RINGTONES) {
      throw new Error(`tối đa ${MAX_CUSTOM_RINGTONES} chuông tự tải lên, hãy xoá bớt chuông cũ.`);
    }
    const id = `${CUSTOM_RINGTONE_PREFIX}${Date.now().toString(36)}`;
    const meta: CustomRingtoneMeta = {
      name: name.trim().slice(0, 40) || 'Chuông của tôi',
      seconds: Math.round(seconds * 10) / 10,
      createdAt: Date.now(),
    };
    const batch = writeBatch(db);
    batch.set(audioRef(id), { audio: Bytes.fromUint8Array(wav) });
    batch.set(indexRef(), { items: { [id]: meta } }, { merge: true });
    const audioSaved = await settledWithin(batch.commit(), 10000);
    const selectionSaved = await settledWithin(
      inboxStore.saveSoundSettings({ ringtoneId: id }),
      audioSaved ? 5000 : 0
    );
    return audioSaved && selectionSaved;
  }

  async function removeCustom(id: string): Promise<void> {
    const batch = writeBatch(db);
    batch.delete(audioRef(id));
    batch.set(indexRef(), { items: { [id]: deleteField() } }, { merge: true });
    const writes: Promise<void>[] = [batch.commit()];
    if (inboxStore.notifSettings.ringtoneId === id) {
      writes.push(inboxStore.saveSoundSettings({ ringtoneId: DEFAULT_RINGTONE_ID }));
    }
    await settledWithin(Promise.all(writes), 5000);
  }

  return { customTones, selected, start, stop, addCustom, removeCustom };
});
