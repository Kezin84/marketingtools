import type { ComputedRef, InjectionKey } from 'vue';
import type { KnownName } from '@/utils/pcSteps';

/** Những thứ kịch bản đã nhớ trước bước đang sửa, các ô chữ dùng để chèn */
export const NAMES: InjectionKey<ComputedRef<KnownName[]>> = Symbol('pc-flow-names');
