<script setup lang="ts">
import { useTemplateRef } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import { useLibrary } from "./library-store";

// Every Skill without one.
type Page = Target["id"] | "updates";
const { current } = defineProps<{ current?: Page }>();
const emit = defineEmits<{
  show: [targetId: Target["id"] | undefined];
  showUpdates: [];
}>();
const { enabledTargets, newVersionCount } = useLibrary();
const menu = useTemplateRef("menu");
defineExpose({ focus: () => menu.value?.focus() });

function jump(event: Event) {
  const select = event.target as HTMLSelectElement;
  const page = select.value as Page | "";
  // The page being left may be shown again.
  select.value = current ?? "";

  if (page === "updates") {
    emit("showUpdates");
  } else {
    emit("show", page || undefined);
  }
}
</script>

<!-- Stands in for the side list when the window is too narrow for it. -->
<template>
  <select
    ref="menu"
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
