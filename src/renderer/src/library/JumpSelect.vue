<script setup lang="ts">
import type { Target } from "../../../shared/loadout-bridge";
import { useLibrary } from "./library-store";

// Every Skill without one.
type Place = Target["id"] | "updates";
const { current } = defineProps<{ current?: Place }>();
const emit = defineEmits<{
  show: [targetId: Target["id"] | undefined];
  showUpdates: [];
}>();
const { enabledTargets, decisionCount } = useLibrary();

function jump(event: Event) {
  const place = (event.target as HTMLSelectElement).value as Place | "";
  if (place === "updates") emit("showUpdates");
  else emit("show", place || undefined);
}
</script>

<!-- Stands in for the side list when the window is too narrow for it. -->
<template>
  <select
    class="jump"
    aria-label="Show Skills for"
    :value="current ?? ''"
    @change="jump"
  >
    <option value="">All Skills</option>
    <option value="updates">
      {{ decisionCount ? `Updates (${decisionCount})` : "Updates" }}
    </option>
    <option v-for="{ id, name } in enabledTargets" :key="id" :value="id">
      {{ name }}
    </option>
  </select>
</template>
