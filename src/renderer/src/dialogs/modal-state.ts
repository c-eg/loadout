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
