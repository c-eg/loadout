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
const { enabledTargets, newVersionCount } = useLibrary();

function jump(event: Event) {
  const menu = event.target as HTMLSelectElement;
  const place = menu.value as Place | "";
  // The page being left may be shown again.
  menu.value = current ?? "";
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
      {{ newVersionCount ? `Updates (${newVersionCount})` : "Updates" }}
    </option>
    <option v-for="{ id, name } in enabledTargets" :key="id" :value="id">
      {{ name }}
    </option>
  </select>
</template>
