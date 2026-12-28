import { computed } from 'vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookBumpStore } from '@/stores/facebookBump';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import type { BumpActor, BumpLine, BumpPost } from '@/utils/facebookApi';
import type { AccountOption } from '@/utils/facebookRail';

export const accountKey = (o: AccountOption): string => `${o.kind}:${o.id}`;
export const isFilled = (l: BumpLine): boolean => Boolean(l.text.trim() || l.file || l.sticker);
export const actorOf = (actors: BumpActor[], o: AccountOption): BumpActor | undefined =>
  actors.find((a) => a.kind === o.kind && a.id === o.id);

/** Các nick và Trang chấm được bài, kèm tình trạng của từng acc */
export function useBumpAccounts() {
  const store = useFacebookBumpStore();
  const fb = useFacebookStore();
  const personal = useFacebookPersonalStore();
  const messenger = useMessengerStore();

  const cookieNicks = computed(() => personal.accounts.filter((a) => a.hasCookie));
  const nickOptions = computed<AccountOption[]>(() =>
    cookieNicks.value.map((a) => ({
      value: a.id,
      kind: 'nick',
      id: a.id,
      name: messenger.nickName(a.id),
    }))
  );
  const choices = computed<AccountOption[]>(() => [
    ...nickOptions.value,
    ...fb.enabledPages.map((p): AccountOption => ({
      value: p.id,
      kind: 'page',
      id: p.id,
      name: p.name,
    })),
  ]);
  const isProven = (o: AccountOption, post: BumpPost): boolean =>
    Boolean(store.state?.proven[accountKey(o)]?.includes(post.place));
  const stoppedOf = (o: AccountOption) => store.state?.stopped[accountKey(o)];
  return { cookieNicks, nickOptions, choices, isProven, stoppedOf };
}
