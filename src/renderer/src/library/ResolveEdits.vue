<script setup lang="ts">
import type {
  LibrarySkill,
  TargetReference,
} from "../../../shared/loadout-bridge";
import { useLibrary } from "./library-store";

const { skill, target } = defineProps<{
  skill: LibrarySkill;
  target: TargetReference;
}>();
const library = useLibrary();
const { busy } = library;
</script>

<!-- Goes beside anything that says a copy was edited outside Loadout. -->
<template>
  <button
    type="button"
    class="secondary-button small-button"
    :aria-label="`Resolve… ${skill.name} in ${target.name}`"
    :aria-disabled="busy || undefined"
    @click="library.ask({ kind: 'resolve-edits', skill, targets: [target] })"
  >
    Resolve…
  </button>
</template>
