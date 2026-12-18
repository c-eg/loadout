<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch, watchEffect } from "vue";
import OutlineIcon from "./icons/OutlineIcon.vue";
import { useToasts, type Toast } from "./toasts";

const { toast } = defineProps<{ toast: Toast }>();
const { dismiss } = useToasts();
function act() {
  dismiss(toast.id);
  toast.action?.run();
}
// Establish the live region before inserting its message.
const mounted = ref(false);
const announcement = ref(0);
onMounted(() => {
  mounted.value = true;
});

const hovered = ref(false);
const focused = ref(false);
const hidden = ref(document.hidden);
function syncVisibility() {
  hidden.value = document.hidden;
}
document.addEventListener("visibilitychange", syncVisibility);
onUnmounted(() =>
  document.removeEventListener("visibilitychange", syncVisibility)
);

watch(
  () => toast,
  (current, _, onCleanup) => {
    // Repeat even identical messages without replacing the focused controls.
    announcement.value++;
    if (current.kind === "warning" || current.kind === "error") return;
    let remaining = 4000;
    const stop = watchEffect((pause) => {
      if (hovered.value || focused.value || hidden.value) return;
      const start = performance.now();
      const timer = window.setTimeout(() => dismiss(current.id), remaining);
      pause(() => {
        window.clearTimeout(timer);
        remaining -= performance.now() - start;
      });
    });
    onCleanup(stop);
  },
  { immediate: true }
);
</script>

<template>
  <div
    class="toast"
    :data-kind="toast.kind"
    @keydown.esc.stop="dismiss(toast.id)"
    @mouseenter="hovered = true"
    @mouseleave="hovered = false"
    @focusin="focused = true"
    @focusout="focused = false"
  >
    <div>
      <span
        :role="toast.kind === 'error' ? 'alert' : 'status'"
        aria-atomic="true"
      >
        <span v-if="mounted" :key="announcement">{{ toast.message }}</span>
      </span>
      <button
        v-if="toast.action"
        type="button"
        class="toast-action"
        @click="act"
      >
        {{ toast.action.label }}
      </button>
    </div>
    <button
      type="button"
      class="toast-dismiss"
      aria-label="Dismiss notification"
      @click="dismiss(toast.id)"
    >
      <OutlineIcon name="close" />
    </button>
  </div>
</template>
