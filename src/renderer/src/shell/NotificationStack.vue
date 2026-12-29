<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  useTemplateRef,
  watch,
} from "vue";
import { useModalOpen } from "../dialogs/modal-state";
import { useToasts, type Toast } from "../toasts";
import NotificationToast from "./NotificationToast.vue";

const { focusFallback } = defineProps<{
  // Where focus goes once nothing here, or where it came from, can have it.
  focusFallback: () => void;
}>();
const emit = defineEmits<{ resize: [height: number] }>();

const { visible, getToast } = useToasts();
const modalOpen = useModalOpen();
// Keep timers and live regions mounted for unchanged toasts. The store can
// still retire or replace them, but only present new messages after close.
const notifications = computed<Toast[]>((previous = []) =>
  modalOpen.value
    ? previous.filter((toast) => getToast(toast.id) === toast)
    : visible.value
);

const region = useTemplateRef("region");
onMounted(() => {
  if (!window.ResizeObserver || !region.value) {
    return;
  }

  const observer = new ResizeObserver(([entry]) => {
    if (entry) {
      emit("resize", entry.contentRect.height);
    }
  });
  observer.observe(region.value);
  onBeforeUnmount(() => observer.disconnect());
});

let returnFocus: HTMLElement | null = null;

function rememberFocus({ relatedTarget }: FocusEvent) {
  if (
    relatedTarget instanceof HTMLElement &&
    !region.value?.contains(relatedTarget)
  ) {
    returnFocus = relatedTarget;
  }
}

// Dismissal, resolution or replacement can remove the focused button.
// Keep the same position in the stack, unless an action moved focus itself.
watch(notifications, async () => {
  const stack = region.value;
  const focused = document.activeElement;

  if (!stack || !focused || !stack.contains(focused)) {
    return;
  }

  const index = [...stack.children].findIndex((child) =>
    child.contains(focused)
  );
  await nextTick();

  if (focused.isConnected || document.activeElement !== document.body) {
    return;
  }

  const buttons = stack.querySelectorAll<HTMLButtonElement>(".toast-dismiss");

  if (buttons.length) {
    buttons[Math.min(index, buttons.length - 1)]?.focus();

    return;
  }

  returnFocus?.focus();
  returnFocus = null;

  if (document.activeElement === document.body) {
    focusFallback();
  }
});
</script>

<template>
  <section
    ref="region"
    :aria-label="notifications.length ? 'Notifications' : undefined"
    class="toasts"
    @focusin="rememberFocus"
  >
    <NotificationToast
      v-for="toast in notifications"
      :key="toast.id"
      :toast="toast"
    />
  </section>
</template>
