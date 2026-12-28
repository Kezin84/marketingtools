import { defineStore } from 'pinia';
import { ref } from 'vue';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '@/config/firebase';
import type {
  CampaignLogDoc,
  PostingScriptDoc,
  PostTemplateDoc,
  ScheduledCampaignDoc,
  StoryScriptDoc,
} from '@/types';

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((v) => stripUndefinedDeep(v)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

export const useSchedulesStore = defineStore('schedules', () => {
  const campaigns = ref<ScheduledCampaignDoc[]>([]);
  const templates = ref<PostTemplateDoc[]>([]);
  const postingScripts = ref<PostingScriptDoc[]>([]);
  /** Bộ nhóm Zalo đã lưu, chỉ có nhóm */
  const zaloSets = ref<PostingScriptDoc[]>([]);
  const storyScripts = ref<StoryScriptDoc[]>([]);
  const logsByCampaign = ref<Record<string, CampaignLogDoc[]>>({});

  let unsubCampaigns: Unsubscribe | null = null;
  let unsubTemplates: Unsubscribe | null = null;

  function start(): void {
    if (!unsubCampaigns) {
      unsubCampaigns = onSnapshot(
        query(collection(db, 'scheduled_campaigns'), orderBy('updatedAt', 'desc')),
        (snap) => {
          campaigns.value = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ScheduledCampaignDoc, 'id'>),
          }));
        }
      );
    }

    if (!unsubTemplates) {
      unsubTemplates = onSnapshot(
        query(collection(db, 'post_templates'), orderBy('updatedAt', 'desc')),
        (snap) => {
          const nextTemplates: PostTemplateDoc[] = [];
          const nextScripts: PostingScriptDoc[] = [];
          const nextStoryScripts: StoryScriptDoc[] = [];
          for (const d of snap.docs) {
            const raw = d.data() as Record<string, unknown>;
            if (raw.kind === 'posting_script') {
              nextScripts.push({
                id: d.id,
                ...(raw as Omit<PostingScriptDoc, 'id'>),
              });
            } else if (raw.kind === 'story_script') {
              nextStoryScripts.push({
                id: d.id,
                ...(raw as Omit<StoryScriptDoc, 'id'>),
              });
            } else {
              nextTemplates.push({
                id: d.id,
                ...(raw as Omit<PostTemplateDoc, 'id'>),
              });
            }
          }
          templates.value = nextTemplates;
          postingScripts.value = nextScripts.filter((s) => !s.platform);
          zaloSets.value = nextScripts.filter((s) => s.platform === 'zalo');
          storyScripts.value = nextStoryScripts;
        }
      );
    }
  }

  function stop(): void {
    unsubCampaigns?.();
    unsubCampaigns = null;
    unsubTemplates?.();
    unsubTemplates = null;
  }

  async function saveCampaign(
    data: Omit<ScheduledCampaignDoc, 'id' | 'createdAt' | 'updatedAt'>,
    id?: string
  ): Promise<string> {
    const now = Date.now();
    if (id) {
      await updateDoc(doc(db, 'scheduled_campaigns', id), {
        ...data,
        updatedAt: now,
      });
      return id;
    }
    const ref = await addDoc(collection(db, 'scheduled_campaigns'), {
      ...data,
      createdAt: now,
      updatedAt: now,
    });
    return ref.id;
  }

  async function toggleCampaignEnabled(id: string, enabled: boolean, nextRunAt?: number | null): Promise<void> {
    const patch: Record<string, unknown> = {
      enabled,
      updatedAt: Date.now(),
    };
    if (nextRunAt !== undefined) {
      patch.nextRunAt = nextRunAt;
    }
    await updateDoc(doc(db, 'scheduled_campaigns', id), patch);
  }

  async function deleteCampaign(id: string): Promise<void> {
    await deleteDoc(doc(db, 'scheduled_campaigns', id));
  }

  async function fetchCampaignLogs(campaignId: string): Promise<CampaignLogDoc[]> {
    const snap = await getDocs(
      query(
        collection(db, 'scheduled_campaigns', campaignId, 'logs'),
        orderBy('startedAt', 'desc'),
        limit(20)
      )
    );
    const list = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<CampaignLogDoc, 'id'>),
    }));
    logsByCampaign.value = {
      ...logsByCampaign.value,
      [campaignId]: list,
    };
    return list;
  }

  async function saveTemplate(
    data: Omit<PostTemplateDoc, 'id' | 'updatedAt'>,
    id?: string
  ): Promise<void> {
    const payload = stripUndefinedDeep({
      ...data,
      kind: 'template' as const,
      updatedAt: Date.now(),
    });
    if (id) {
      await updateDoc(doc(db, 'post_templates', id), payload);
    } else {
      await addDoc(collection(db, 'post_templates'), payload);
    }
  }

  async function deleteTemplate(id: string): Promise<void> {
    await deleteDoc(doc(db, 'post_templates', id));
  }

  async function savePostingScript(
    data: Omit<PostingScriptDoc, 'id' | 'kind' | 'updatedAt'>,
    id?: string
  ): Promise<string> {
    const payload = stripUndefinedDeep({
      ...data,
      kind: 'posting_script' as const,
      updatedAt: Date.now(),
    });
    if (id) {
      await updateDoc(doc(db, 'post_templates', id), payload);
      return id;
    }
    const ref = await addDoc(collection(db, 'post_templates'), payload);
    return ref.id;
  }

  async function deletePostingScript(id: string): Promise<void> {
    await deleteDoc(doc(db, 'post_templates', id));
  }

  async function saveStoryScript(
    data: Omit<StoryScriptDoc, 'id' | 'kind' | 'updatedAt'>,
    id?: string
  ): Promise<string> {
    const payload = stripUndefinedDeep({
      ...data,
      kind: 'story_script' as const,
      updatedAt: Date.now(),
    });
    if (id) {
      await updateDoc(doc(db, 'post_templates', id), payload);
      return id;
    }
    const ref = await addDoc(collection(db, 'post_templates'), payload);
    return ref.id;
  }

  async function deleteStoryScript(id: string): Promise<void> {
    await deleteDoc(doc(db, 'post_templates', id));
  }

  return {
    campaigns,
    templates,
    postingScripts,
    zaloSets,
    storyScripts,
    logsByCampaign,
    start,
    stop,
    saveCampaign,
    toggleCampaignEnabled,
    deleteCampaign,
    fetchCampaignLogs,
    saveTemplate,
    deleteTemplate,
    savePostingScript,
    deletePostingScript,
    saveStoryScript,
    deleteStoryScript,
  };
});

/**
 * Computes the next scheduled UTC timestamp (ms) for daily / weekly / interval / once_multi campaigns.
 * Supports multiple daily `timeSlots`, optional inclusive `startDate` and `endDate` (YYYY-MM-DD).
 */
export function computeClientNextRunAt(params: {
  mode: ScheduledCampaignDoc['mode'];
  onceDateTimeIso?: string;
  timeOfDay?: string;
  timeSlots?: string[];
  daysOfWeek?: number[];
  intervalMinutes?: number;
  startDate?: string | null;
  endDate?: string | null;
}): number | null {
  const now = Date.now();
  if (params.mode === 'once_multi') {
    if (!params.onceDateTimeIso) return now + 5 * 60_000;
    const ts = new Date(params.onceDateTimeIso).getTime();
    return Number.isFinite(ts) ? ts : now + 5 * 60_000;
  }

  const parseYmd = (v?: string | null) => {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
    const [yr, mo, dy] = v.split('-').map(Number);
    if (!yr || !mo || !dy) return null;
    return { yr, mo, dy };
  };

  const parseHm = (v?: string | null) => {
    if (typeof v !== 'string' || !/^\d{2}:\d{2}$/.test(v)) return null;
    const [hh, mm] = v.split(':').map(Number);
    if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
      return null;
    }
    return { hh, mm };
  };

  const pad = (n: number) => String(n).padStart(2, '0');
  const formatYmd = (d: Date) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  const startParts = parseYmd(params.startDate);
  const endParts = parseYmd(params.endDate);
  const endLimitMs = endParts
    ? new Date(endParts.yr, endParts.mo - 1, endParts.dy, 23, 59, 59, 999).getTime()
    : null;

  if (params.mode === 'interval') {
    const mins = Math.max(5, Number(params.intervalMinutes || 60));
    const stepMs = mins * 60_000;
    const hm = parseHm(params.timeOfDay);
    let candidate = now + stepMs;

    if (startParts || hm) {
      const today = new Date(now);
      const yr = startParts?.yr ?? today.getFullYear();
      const mo = startParts?.mo ?? today.getMonth() + 1;
      const dy = startParts?.dy ?? today.getDate();
      const hh = hm?.hh ?? 0;
      const mm = hm?.mm ?? 0;
      const anchorMs = new Date(yr, mo - 1, dy, hh, mm, 0, 0).getTime();
      if (anchorMs > now + 30_000) {
        candidate = anchorMs;
      } else if (hm) {
        const steps = Math.ceil((now + 30_000 - anchorMs) / stepMs);
        candidate = anchorMs + steps * stepMs;
      }
    }

    if (endLimitMs !== null && candidate > endLimitMs) {
      return null;
    }
    return candidate;
  }

  const rawSlots =
    Array.isArray(params.timeSlots) && params.timeSlots.length > 0
      ? params.timeSlots
      : [params.timeOfDay || '09:00'];
  const slotMap = new Map<number, { hh: number; mm: number }>();
  for (const s of rawSlots) {
    const parsed = parseHm(s);
    if (parsed) slotMap.set(parsed.hh * 60 + parsed.mm, parsed);
  }
  if (slotMap.size === 0) {
    slotMap.set(9 * 60, { hh: 9, mm: 0 });
  }
  const sortedSlots = [...slotMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, slot]) => slot);

  const allowed =
    params.mode === 'weekly' && params.daysOfWeek && params.daysOfWeek.length > 0
      ? new Set(params.daysOfWeek)
      : null;

  const today = new Date(now);
  const todayYmd = formatYmd(today);
  const scanStartYmd =
    params.startDate && startParts && params.startDate > todayYmd
      ? params.startDate
      : todayYmd;

  if (params.endDate && endParts && scanStartYmd > params.endDate) {
    return null;
  }

  const scanBase = parseYmd(scanStartYmd)!;

  for (let offset = 0; offset <= 14; offset++) {
    const dayDate = new Date(scanBase.yr, scanBase.mo - 1, scanBase.dy + offset);
    const dayYmd = formatYmd(dayDate);
    if (params.endDate && endParts && dayYmd > params.endDate) {
      return null;
    }
    if (allowed && !allowed.has(dayDate.getDay())) continue;
    for (const slot of sortedSlots) {
      const candidate = new Date(
        dayDate.getFullYear(),
        dayDate.getMonth(),
        dayDate.getDate(),
        slot.hh,
        slot.mm,
        0,
        0
      ).getTime();
      if (candidate > now + 30_000) {
        if (endLimitMs !== null && candidate > endLimitMs) {
          return null;
        }
        return candidate;
      }
    }
  }
  return null;
}
