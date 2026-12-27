import { inject, provide, type ComputedRef, type InjectionKey } from 'vue';
import { useCallsStore } from '@/stores/calls';
import type { CallTarget } from '@/utils/calls/callApi';

type CallBack = (() => ((video: boolean) => void) | null) | undefined;
const KEY: InjectionKey<CallBack> = Symbol('callBack');

/** Khung chat cho biết đang nói chuyện với ai, để thẻ cuộc gọi bên trong có nút gọi lại */
export function provideCallBack(target: ComputedRef<CallTarget | null>): void {
  const store = useCallsStore();
  provide(KEY, () => {
    const to = target.value;
    if (!to || store.live || !store.platforms.includes(to.platform)) return null;
    return (video) => void store.start(to, video);
  });
}

export const useCallBack = (): CallBack => inject(KEY, undefined);
