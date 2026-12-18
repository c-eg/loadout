import { computed, inject, shallowReactive, type InjectionKey } from "vue";

export interface Toast {
  id: string;
  kind: "success" | "info" | "warning" | "error";
  message: string;
  action?: { label: string; run: () => void; disabled?: () => boolean };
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
    dismiss(id: string) {
      messages.delete(id);
    },
  };
}

export const toastsKey: InjectionKey<ReturnType<typeof createToasts>> =
  Symbol("toasts");

export function useToasts() {
  const toasts = inject(toastsKey);
  if (!toasts)
    throw new Error("Notifications have not been provided to the app.");
  return toasts;
}
