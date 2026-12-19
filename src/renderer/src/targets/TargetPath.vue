<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useId,
  useTemplateRef,
  watch,
} from "vue";

const { path, targetName, visible } = defineProps<{
  path: string;
  targetName: string;
  visible: boolean;
}>();
const pathId = useId();
const measure = useTemplateRef("measure");
const text = useTemplateRef("text");
const button = useTemplateRef("button");
const display = ref<"fits" | "short" | "full">("fits");
const label = computed(() =>
  display.value === "full" ? "Short path" : "Full path"
);

const shortPath = computed(() => {
  const separator = path.startsWith("/") ? "/" : "\\";
  const parts = path.split(separator);
  // In a nested folder like .gemini/config/skills, "config" alone
  // doesn't identify the tool.
  const end = parts.splice(parts.at(-2) === "config" ? -3 : -2);
  if (parts.length < 2) return path;
  // Keep the root and, where possible, the start of the home directory.
  const start = parts.slice(0, Math.min(3, parts.length - 1));
  while (start.length > 1 && start.join(separator).length > 16) start.pop();
  return [...start, "…", ...end].join(separator);
});

function checkFit() {
  const line = measure.value;
  if (!line?.clientWidth) return; // The screen or group is hidden.
  if (line.scrollWidth > line.clientWidth && shortPath.value !== path) {
    if (display.value === "fits") display.value = "short";
  } else {
    if (document.activeElement === button.value) text.value?.focus();
    display.value = "fits";
  }
}

onMounted(() => {
  if (!window.ResizeObserver || !measure.value) return;
  checkFit();
  const observer = new ResizeObserver(checkFit);
  observer.observe(measure.value);
  onBeforeUnmount(() => observer.disconnect());
});
// A Tab immediately after opening the screen or group can precede the
// first ResizeObserver notification. Include the new controls in that Tab.
watch([() => path, () => visible], () => nextTick(checkFit));

async function toggle() {
  display.value = display.value === "short" ? "full" : "short";
  await nextTick();
  button.value?.scrollIntoView({ block: "nearest" });
}
</script>

<template>
  <div class="target-path">
    <!-- Measure a single line independently of the visible text and button. -->
    <span
      ref="measure"
      class="target-path-measure"
      :data-path="path"
      aria-hidden="true"
    />
    <code :id="pathId" ref="text" tabindex="-1">{{
      display === "short" ? shortPath : path
    }}</code>
    <button
      v-if="display !== 'fits'"
      ref="button"
      type="button"
      :aria-label="`${label} for ${targetName}`"
      :aria-controls="pathId"
      :aria-expanded="display === 'full'"
      :aria-describedby="display === 'full' ? pathId : undefined"
      @click="toggle"
    >
      {{ label }}
    </button>
  </div>
</template>
