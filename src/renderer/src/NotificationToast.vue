<script setup lang="ts">
import {
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  useTemplateRef,
  watch,
  watchEffect,
} from "vue";
import { useModalOpen } from "./dialogs/modal-state";
import OutlineIcon from "./icons/OutlineIcon.vue";
import { useToasts, type Toast } from "./toasts";

const { toast } = defineProps<{ toast: Toast }>();
const { dismiss } = useToasts();
const modalOpen = useModalOpen();
function act(action: NonNullable<Toast["action"]>) {
  if (action.disabled?.()) return;
  if (action.dismissOnRun !== false) dismiss(toast.id);
  action.run();
}
// Establish the live region before inserting its message.
const mounted = ref(false);
const announcement = ref(0);
const element = useTemplateRef("element");
const inView = ref(!window.IntersectionObserver);
onMounted(async () => {
  mounted.value = true;
  if (!window.IntersectionObserver || !element.value) return;
  const region = element.value.parentElement;
  // A short window can clip the stack. Count only time the message can
  // be read, allowing for subpixel rounding at fractional zoom.
  const observer = new IntersectionObserver(
    (entries) => {
      const entry = entries.at(-1);
      if (entry) inView.value = entry.intersectionRatio >= 0.99;
    },
    { root: region, threshold: 0.99 }
  );
  observer.observe(element.value);
  onUnmounted(() => observer.disconnect());
  await nextTick();
  if (!region?.matches(":focus-within, :hover")) {
    element.value?.scrollIntoView({ block: "nearest" });
  }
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
      if (
        modalOpen.value ||
        !inView.value ||
        hovered.value ||
        focused.value ||
        hidden.value
      )
        return;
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
      <span
        :role="toast.kind === 'error' ? 'alert' : 'status'"
        aria-atomic="true"
      >
        <span v-if="mounted" :key="announcement">{{ toast.message }}</span>
      </span>
      <template
        v-for="(action, index) in [toast.action, toast.secondaryAction]"
        :key="index"
      >
        <button
          v-if="action"
          type="button"
          class="toast-action"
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
      class="toast-dismiss"
      :aria-label="`Dismiss notification: ${toast.message}`"
      @click="dismiss(toast.id)"
    >
      <OutlineIcon name="close" />
    </button>
  </div>
</template>
