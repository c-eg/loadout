<script setup lang="ts">
import { ref, useTemplateRef, watch } from "vue";
import { useModalOpen } from "../dialogs/modal-state";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useToasts, type Toast } from "../toasts";
import { useToastTimer } from "./toast-timer";
import { useToastVisibility } from "./toast-visibility";

const { toast } = defineProps<{ toast: Toast }>();
const { dismiss } = useToasts();
const modalOpen = useModalOpen();
const hovered = ref(false);
const focused = ref(false);
// An action that leaves this open can fail, so it stays until that is settled.
const used = ref(false);
const { inView, liveRegionReady } = useToastVisibility(
  useTemplateRef("element"),
  () => toast.kind === "error"
);
const startTimer = useToastTimer(
  () =>
    used.value ||
    modalOpen.value ||
    !inView.value ||
    hovered.value ||
    focused.value,
  dismiss
);

// Repeat even identical messages without replacing the focused controls.
const announcement = ref(0);
watch(
  () => toast,
  (current, _, onCleanup) => {
    announcement.value++;
    used.value = false;
    const stop = startTimer(current);

    if (stop) {
      onCleanup(stop);
    }
  },
  { immediate: true }
);

function act(action: NonNullable<Toast["action"]>) {
  if (action.disabled?.()) {
    return;
  }

  if (action.dismissOnRun === false) {
    used.value = true;
  } else {
    dismiss(toast.id);
  }

  action.run();
}
</script>

<template>
  <div
    ref="element"
    class="toast"
    :data-kind="toast.kind"
    @keydown.esc.stop="dismiss(toast.id)"
    @mouseenter="hovered = true"
    @mouseleave="hovered = false"
    @focusin="focused = true"
    @focusout="focused = false"
  >
    <OutlineIcon :name="toast.kind" class="toast-severity" />
    <div>
      <span v-if="!liveRegionReady" aria-hidden="true">{{
        toast.message
      }}</span>
      <span
        :role="toast.kind === 'error' ? 'alert' : 'status'"
        aria-atomic="true"
      >
        <span v-if="liveRegionReady" :key="announcement">{{
          toast.message
        }}</span>
      </span>
      <template
        v-for="(action, index) in [toast.action, toast.secondaryAction]"
        :key="index"
      >
        <button
          v-if="action"
          type="button"
          class="secondary-button small-button toast-action"
          :aria-label="action.name"
          :aria-disabled="action.disabled?.() || undefined"
          :tabindex="action.disabled?.() ? -1 : undefined"
          @click="act(action)"
        >
          {{ action.label }}
        </button>
      </template>
    </div>
    <button
      type="button"
      class="icon-button toast-dismiss"
      :aria-label="`Dismiss notification: ${toast.message}`"
      @click="dismiss(toast.id)"
    >
      <OutlineIcon name="close" />
    </button>
  </div>
</template>
