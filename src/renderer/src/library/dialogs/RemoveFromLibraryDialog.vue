<script setup lang="ts">
import { computed } from "vue";
import type {
  ActiveTarget,
  LibrarySkill,
} from "../../../../shared/loadout-bridge";
import ConfirmationDialog from "../../dialogs/ConfirmationDialog.vue";
import { useLibrary } from "../library-store";
import { namesOf } from "../skill-places";
import { describeEditedCopiesStaying } from "../store/change-messages";

const { skill } = defineProps<{ skill: LibrarySkill }>();
const library = useLibrary();

function placesWith(copy: ActiveTarget["copy"]) {
  return skill.activeTargets.filter((target) => target.copy === copy);
}
function describeDeletedCopies(places: ActiveTarget[]) {
  if (!places.length) return "No AI tool is using a copy Loadout would delete.";
  const copies = places.length === 1 ? "copy" : "copies";
  return `Loadout also deletes its ${copies} in ${namesOf(places)}.`;
}
const explanation = computed(() => {
  const edited = placesWith("modified");
  const unchecked = placesWith("not-checked");
  const sentences = [describeDeletedCopies(placesWith("synced"))];
  if (edited.length) sentences.push(describeEditedCopiesStaying(edited));
  if (unchecked.length)
    sentences.push(
      `Loadout isn’t checking ${namesOf(unchecked)}, so any files there stay too.`
    );
  return sentences.join(" ");
});
</script>

<template>
  <ConfirmationDialog
    :title="`Remove ${skill.name} from your Library?`"
    confirm-label="Remove from Library"
    @confirm="library.removeFromLibrary(skill)"
    @cancel="library.settle"
  >
    <p>{{ explanation }}</p>
  </ConfirmationDialog>
</template>
