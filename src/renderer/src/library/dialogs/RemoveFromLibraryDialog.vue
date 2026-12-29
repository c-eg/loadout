<script setup lang="ts">
import { computed } from "vue";
import type {
  ActiveTarget,
  LibrarySkill,
} from "../../../../shared/loadout-bridge";
import ConfirmationDialog from "../../dialogs/ConfirmationDialog.vue";
import { useLibrary } from "../library-store";
import { namesOf } from "../skill-targets";
import { describeModifiedCopiesStaying } from "../store/change-messages";

const { skill } = defineProps<{ skill: LibrarySkill }>();
const library = useLibrary();

function targetsWith(copy: ActiveTarget["copy"]) {
  return skill.activeTargets.filter((target) => target.copy === copy);
}

function describeDeletedCopies(targets: ActiveTarget[]) {
  const copies = targets.length === 1 ? "copy" : "copies";

  return `Loadout also deletes its ${copies} in ${namesOf(targets)}.`;
}

const explanation = computed(() => {
  const synced = targetsWith("synced");
  const modified = targetsWith("modified");
  const unchecked = targetsWith("not-checked");
  const sentences = [];

  if (synced.length) {
    sentences.push(describeDeletedCopies(synced));
  }

  if (modified.length) {
    sentences.push(describeModifiedCopiesStaying(modified));
  }

  if (unchecked.length) {
    sentences.push(
      `Loadout isn’t checking ${namesOf(unchecked)}, so any files there stay.`
    );
  }

  return sentences.join(" ") || "No AI tool is using it.";
});
</script>

<template>
  <ConfirmationDialog
    :title="`Remove ${skill.name} from your Library?`"
    confirm-label="Remove from Library"
    @confirm="library.answer('delete')"
    @cancel="library.settle"
  >
    <p>{{ explanation }}</p>
  </ConfirmationDialog>
</template>
