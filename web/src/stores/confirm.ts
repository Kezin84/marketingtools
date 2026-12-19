import { defineStore } from 'pinia';
import { ref } from 'vue';

export type ConfirmVariant = 'danger' | 'warning' | 'primary';

export interface ConfirmChoice {
  value: string;
  label: string;
  description?: string;
}

export interface ConfirmOptions {
  title: string;
  message: string;
  detail?: string;
  confirmText?: string;
  cancelText?: string;
  variant?: ConfirmVariant;
  choices?: ConfirmChoice[];
  defaultChoice?: string;
}

export interface ConfirmChoiceResult {
  confirmed: boolean;
  choice: string;
}

export const useConfirmStore = defineStore('confirm', () => {
  const open = ref(false);
  const selectedChoice = ref('');
  const options = ref<
    Required<Omit<ConfirmOptions, 'detail' | 'choices' | 'defaultChoice'>> & {
      detail: string;
      choices: ConfirmChoice[];
    }
  >({
    title: 'Xác nhận thao tác',
    message: '',
    detail: '',
    confirmText: 'Xác nhận',
    cancelText: 'Huỷ',
    variant: 'primary',
    choices: [],
  });

  let resolver: ((result: ConfirmChoiceResult) => void) | null = null;

  function openDialog(opts: ConfirmOptions): Promise<ConfirmChoiceResult> {
    if (resolver) {
      resolver({ confirmed: false, choice: selectedChoice.value });
      resolver = null;
    }

    const variant = opts.variant || 'primary';
    const choices = opts.choices || [];
    selectedChoice.value = opts.defaultChoice ?? choices[0]?.value ?? '';

    options.value = {
      title: opts.title,
      message: opts.message,
      detail: opts.detail || '',
      confirmText:
        opts.confirmText ||
        (variant === 'danger' ? 'Xoá ngay' : variant === 'warning' ? 'Tiếp tục' : 'Xác nhận'),
      cancelText: opts.cancelText || 'Huỷ',
      variant,
      choices,
    };
    open.value = true;

    return new Promise<ConfirmChoiceResult>((resolve) => {
      resolver = resolve;
    });
  }

  async function ask(opts: ConfirmOptions): Promise<boolean> {
    const res = await openDialog(opts);
    return res.confirmed;
  }

  function askWithChoice(opts: ConfirmOptions): Promise<ConfirmChoiceResult> {
    return openDialog(opts);
  }

  function respond(confirmed: boolean): void {
    open.value = false;
    const fn = resolver;
    const choice = selectedChoice.value;
    resolver = null;
    fn?.({ confirmed, choice });
  }

  return {
    open,
    selectedChoice,
    options,
    ask,
    askWithChoice,
    respond,
  };
});
