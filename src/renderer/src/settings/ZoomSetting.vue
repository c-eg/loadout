<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";
import { messageOf } from "../../../shared/error-message";
import type { ZoomAction } from "../../../shared/loadout-bridge";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";

const bridge = useLoadoutBridge();
const announce = useAnnouncement();
const controls = useTemplateRef("controls");

// Ignore floating point noise at Chromium's limits, but distinguish 25%
// from the shortcut step just above it (about 25.48%).
function zoomFactor() {
  return Number(bridge.getZoomFactor().toFixed(4));
}
const factor = ref(zoomFactor());
const percentage = computed(() => `${Math.round(factor.value * 100)}%`);
watch(percentage, (value) => announce(`Zoom ${value}.`));
const error = ref("");
const disabled = computed(() => ({
  out: factor.value <= 0.25,
  in: factor.value >= 5,
  reset: factor.value === 1,
}));

async function change(action: ZoomAction) {
  if (disabled.value[action]) return;
  error.value = "";
  try {
    await bridge.changeZoom(action);
  } catch (cause) {
    error.value = `Couldn't change zoom: ${messageOf(cause)}`;
  }
}

// Page zoom resizes the viewport. Read Electron's factor so display scaling
// doesn't contribute to the percentage.
function refresh() {
  const next = zoomFactor();
  if (next === factor.value) return;
  factor.value = next;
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
  >
    <span id="zoom-label">Zoom</span>
    <div ref="controls" class="zoom-controls">
      <div class="zoom-steps">
        <button
          type="button"
          class="secondary-button"
          aria-label="Zoom out"
          :aria-disabled="disabled.out"
          @click="change('out')"
        >
          −
        </button>
        <span>{{ percentage }}</span>
        <button
          type="button"
          class="secondary-button"
          aria-label="Zoom in"
          :aria-disabled="disabled.in"
          @click="change('in')"
        >
          +
        </button>
      </div>
      <button
        type="button"
        class="secondary-button"
        aria-label="Reset zoom to 100%"
        :aria-disabled="disabled.reset"
        @click="change('reset')"
      >
        Reset
      </button>
    </div>
  </div>
  <p v-if="error" role="alert" class="error-message">{{ error }}</p>
</template>
