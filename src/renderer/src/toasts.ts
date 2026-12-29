import { computed, inject, shallowReactive, type InjectionKey } from "vue";

interface ToastAction {
  label: string;
  // Says which one it is, if several with the same label can be on screen.
  name?: string;
  run: () => void;
  disabled?: () => boolean;
  dismissOnRun?: boolean;
}

export interface Toast {
  id: string;
  kind: "success" | "info" | "warning" | "error";
  message: string;
  action?: ToastAction;
  secondaryAction?: ToastAction;
}

export function createToasts() {
  const messages = shallowReactive(new Map<string, Toast>());

  return {
    visible: computed(() => [...messages.values()].slice(0, 3)),
    getToast(id: string) {
      return messages.get(id);
    },
    notify(toast: Toast) {
      messages.set(toast.id, { ...toast });
    },
    dismiss(id: string, kind?: Toast["kind"]) {
      if (kind && messages.get(id)?.kind !== kind) {
        return;
      }

      messages.delete(id);
    },
  };
}

export const toastsKey: InjectionKey<ReturnType<typeof createToasts>> =
  Symbol("toasts");

export function useToasts() {
  const toasts = inject(toastsKey);

  if (!toasts) {
    throw new Error("Notifications have not been provided to the app.");
  }

  return toasts;
}
