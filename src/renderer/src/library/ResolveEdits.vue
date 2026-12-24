<script setup lang="ts">
import type {
  LibrarySkill,
  TargetReference,
} from "../../../shared/loadout-bridge";
import { useLibrary } from "./library-store";
import { namesOf } from "./skill-places";

const { skill, places } = defineProps<{
  skill: LibrarySkill;
  places: TargetReference[];
}>();
const library = useLibrary();
const { busy } = library;
</script>

<!-- Goes beside anything that says a copy was edited outside Loadout. -->
<template>
  <button
    type="button"
    class="secondary-button small-button"
    :aria-label="`Resolve… ${skill.name} in ${namesOf(places)}`"
    :aria-disabled="busy || undefined"
    @click="library.ask({ kind: 'resolve-edits', skill, targets: places })"
  >
    Resolve…
  </button>
</template>
