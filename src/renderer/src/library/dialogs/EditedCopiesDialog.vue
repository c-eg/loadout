<script setup lang="ts">
import { computed } from "vue";
import ConfirmationDialog from "../../dialogs/ConfirmationDialog.vue";
import { useLibrary } from "../library-store";
import type { PendingChoice } from "../pending-choice";
import { editedIn, namesOf } from "../skill-places";

const { choice } = defineProps<{
  choice: Extract<PendingChoice, { kind: "resolve-edits" | "update-edited" }>;
}>();
const library = useLibrary();

// The same question, whether or not an update follows.
const question = computed(() => {
  if (choice.kind === "resolve-edits")
    return {
      copies: choice.copies,
      confirmLabel: "Use the Library version",
      replacing: "go back to the version in your Library",
    };
  return {
    copies: editedIn(choice.skill),
    confirmLabel: "Use the new version",
    replacing: "use the new version",
  };
});
const places = computed(() => namesOf(question.value.copies));
const single = computed(() => question.value.copies.length === 1);
const modifiedCopies = computed(
  () => `modified ${single.value ? "copy" : "copies"}`
);
</script>

<template>
  <ConfirmationDialog
    :title="`${choice.skill.name} was modified in ${places}`"
    :again="choice.again"
    :confirm-label="question.confirmLabel"
    :alternative-label="`Keep the ${modifiedCopies}`"
    @confirm="library.answer('delete')"
    @alternative="library.answer('keep')"
    @cancel="library.settle"
  >
    <p>
      Keep the {{ modifiedCopies }} and {{ places }}
      {{ single ? "goes" : "go" }} on using {{ single ? "it" : "them" }}.
      Loadout stops managing {{ single ? "that copy" : "those copies" }}.
    </p>
    <p>
      Or {{ question.replacing }}, which deletes the {{ modifiedCopies }} for
      good.
    </p>
  </ConfirmationDialog>
</template>
