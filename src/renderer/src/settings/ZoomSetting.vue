<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  useTemplateRef,
  watch,
} from "vue";
import { messageOf } from "../../../shared/error-message";
import type { ZoomAction } from "../../../shared/loadout-bridge";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";

const bridge = useLoadoutBridge();
const announce = useAnnouncement();
const controls = useTemplateRef("controls");
const changeError = useTemplateRef("changeError");

// Ignore floating point noise at Chromium's limits, but distinguish 25%
// from the shortcut step just above it (about 25.48%).
function zoomFactor() {
  return Number(bridge.getZoomFactor().toFixed(4));
}
const factor = ref(zoomFactor());
const percentage = computed(() => {
  const percent = factor.value * 100;
  const nearMinimum = percent > 25 && percent < 25.5;
  return `${percent.toFixed(nearMinimum ? 1 : 0)}%`;
});
watch(percentage, (value) => announce(`Zoom ${value}.`));
type State = { kind: "ready" | "changing" } | { kind: "failed"; error: string };
const state = ref<State>({ kind: "ready" });
const changing = computed(() => state.value.kind === "changing");
const disabled = computed(() => ({
  out: changing.value || factor.value <= 0.25,
  in: changing.value || factor.value >= 5,
  reset: changing.value || factor.value === 1,
}));

async function change(action: ZoomAction) {
  if (disabled.value[action]) return;
  const previous = factor.value;
  const focused = document.activeElement;
  state.value = { kind: "changing" };
  try {
    await bridge.changeZoom(action);
    state.value = { kind: "ready" };
  } catch (cause) {
    if (factor.value !== previous) {
      state.value = { kind: "ready" };
      return;
    }
    state.value = {
      kind: "failed",
      error: `Couldn't change zoom: ${messageOf(cause)}`,
    };
    await nextTick();
    // Keep the button visible if the error and controls can't fit together.
    if (
      focused &&
      focused === document.activeElement &&
      controls.value?.contains(focused)
    ) {
      changeError.value?.scrollIntoView?.({ block: "nearest" });
      focused.scrollIntoView?.({ block: "nearest" });
    }
  }
}

// Page zoom resizes the viewport. Read Electron's factor so display scaling
// doesn't contribute to the percentage.
function refresh() {
  const next = zoomFactor();
  if (next === factor.value) return;
  factor.value = next;
  if (state.value.kind === "failed") state.value = { kind: "ready" };
  const focused = document.activeElement;
  if (focused && controls.value?.contains(focused)) {
    focused.scrollIntoView?.({ block: "nearest" });
  }
}
window.addEventListener("resize", refresh);
onBeforeUnmount(() => window.removeEventListener("resize", refresh));
</script>

<template>
  <div
    class="appearance-setting zoom-setting"
    role="group"
    aria-labelledby="zoom-label"
    aria-describedby="zoom-value"
  >
    <span id="zoom-label">Zoom</span>
    <div ref="controls" class="zoom-controls">
      <div class="zoom-steps">
        <button
          type="button"
          class="secondary-button"
          aria-label="Zoom out"
          :aria-disabled="disabled.out || undefined"
          @click="change('out')"
        >
          −
        </button>
        <span id="zoom-value">{{ percentage }}</span>
        <button
          type="button"
          class="secondary-button"
          aria-label="Zoom in"
          :aria-disabled="disabled.in || undefined"
          @click="change('in')"
        >
          +
        </button>
      </div>
      <button
        type="button"
        class="secondary-button"
        aria-label="Reset zoom to 100%"
        :aria-disabled="disabled.reset || undefined"
        @click="change('reset')"
      >
        Reset
      </button>
    </div>
  </div>
  <p
    v-if="state.kind === 'failed'"
    ref="changeError"
    role="alert"
    class="error-message"
  >
    {{ state.error }}
  </p>
</template>
