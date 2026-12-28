<script setup lang="ts">
import { computed } from "vue";
import type {
  LibrarySkill,
  TargetReference,
} from "../../../shared/loadout-bridge";
import { useLibrary } from "./library-store";
import { editedIn } from "./skill-places";

const { skill, target } = defineProps<{
  skill: LibrarySkill;
  target: TargetReference;
}>();
const library = useLibrary();
const { busy } = library;
const copy = computed(() => editedIn(skill).find(({ id }) => id === target.id));
</script>

<!-- Goes beside anything that says a copy was modified outside Loadout. -->
<template>
  <button
    v-if="copy"
    type="button"
    class="secondary-button small-button"
    :aria-label="`Resolve… ${skill.name} in ${target.name}`"
    :aria-disabled="busy || undefined"
    @click="library.ask({ kind: 'resolve-edits', skill, copy })"
  >
    Resolve…
  </button>
</template>
