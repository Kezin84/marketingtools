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
  PostTemplateDoc,
  ScheduledCampaignDoc,
} from '@/types';

export const useSchedulesStore = defineStore('schedules', () => {
  const campaigns = ref<ScheduledCampaignDoc[]>([]);
  const templates = ref<PostTemplateDoc[]>([]);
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
          templates.value = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<PostTemplateDoc, 'id'>),
          }));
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
    const payload = {
      ...data,
      updatedAt: Date.now(),
    };
    if (id) {
      await updateDoc(doc(db, 'post_templates', id), payload);
    } else {
      await addDoc(collection(db, 'post_templates'), payload);
    }
  }

  async function deleteTemplate(id: string): Promise<void> {
    await deleteDoc(doc(db, 'post_templates', id));
  }

  return {
    campaigns,
    templates,
    logsByCampaign,
    start,
    stop,
    saveCampaign,
    toggleCampaignEnabled,
    deleteCampaign,
    fetchCampaignLogs,
    saveTemplate,
    deleteTemplate,
  };
});

/**
 * Computes the next scheduled UTC timestamp (ms) for daily / weekly / interval campaigns.
 */
export function computeClientNextRunAt(params: {
  mode: ScheduledCampaignDoc['mode'];
  onceDateTimeIso?: string;
  timeOfDay?: string;
  daysOfWeek?: number[];
  intervalMinutes?: number;
}): number | null {
  const now = Date.now();
  if (params.mode === 'once_multi') {
    if (!params.onceDateTimeIso) return now + 5 * 60_000;
    const ts = new Date(params.onceDateTimeIso).getTime();
    return Number.isFinite(ts) ? ts : now + 5 * 60_000;
  }
  if (params.mode === 'interval') {
    const mins = Math.max(5, Number(params.intervalMinutes || 60));
    return now + mins * 60_000;
  }

  const [hh, mm] = (params.timeOfDay || '09:00').split(':').map((n) => Number(n) || 0);
  const allowed =
    params.mode === 'weekly' && params.daysOfWeek && params.daysOfWeek.length > 0
      ? new Set(params.daysOfWeek)
      : null;

  for (let offset = 0; offset <= 14; offset++) {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    d.setHours(hh, mm, 0, 0);
    if (allowed && !allowed.has(d.getDay())) continue;
    if (d.getTime() > now + 30_000) {
      return d.getTime();
    }
  }
  return now + 86_400_000;
}
