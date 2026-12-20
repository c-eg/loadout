import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  onUnmounted,
  type InjectionKey,
  type Ref,
} from "vue";

export const modalCountKey: InjectionKey<Ref<number>> = Symbol("modalCount");

function useModalCount() {
  const count = inject(modalCountKey);
  if (!count) throw new Error("Modal state has not been provided to the app.");
  return count;
}

export function useModalOpen() {
  const count = useModalCount();
  return computed(() => count.value > 0);
}

export function useModalDialog(
  dialog: Readonly<Ref<HTMLDialogElement | null>>
) {
  const count = useModalCount();
  // Reserve presentation through the DOM flush, including when one question
  // replaces another. Screens mount their questions only while visible.
  onMounted(async () => {
    count.value++;
    // The parent v-show can reveal the screen after this child mounts.
    await nextTick();
    dialog.value?.showModal();
  });
  onBeforeUnmount(() => dialog.value?.close());
  onUnmounted(() => count.value--);
}

// Electron can move focus to the document at either end of a native modal.
// Let Chromium handle travel between controls, including any in the slot.
export function wrapTab(event: KeyboardEvent) {
  const dialog = event.currentTarget as HTMLDialogElement;
  const stops = [...dialog.querySelectorAll<HTMLElement>("*")].filter(
    (element) =>
      element.tabIndex >= 0 &&
      // Only the selected radio is a Tab stop in the file choices.
      !element.matches(':disabled, input[type="radio"]:not(:checked)') &&
      element.checkVisibility?.({ visibilityProperty: true }) !== false
  );
  const first = stops[0];
  const last = stops.at(-1);
  if (
    event.target === (event.shiftKey ? first : last) ||
    (event.shiftKey &&
      event.target instanceof HTMLElement &&
      event.target.tabIndex < 0)
  ) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}
