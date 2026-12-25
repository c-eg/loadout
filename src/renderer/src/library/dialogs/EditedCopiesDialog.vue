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
  if (choice.kind === "resolve-edits") {
    const { skill, copy } = choice;
    return {
      copies: [copy],
      confirmLabel: "Use the Library version",
      replacing: "go back to the version in your Library",
      replace: () => library.replaceEdits(skill, copy),
      keep: () => library.keepEdits(skill, copy),
    };
  }
  const { skill } = choice;
  return {
    copies: editedIn(skill),
    confirmLabel: "Use the new version",
    replacing: "use the new version",
    replace: () => library.installUpdates([skill], "replace"),
    keep: () => library.installUpdates([skill], "keep"),
  };
});
const places = computed(() => namesOf(question.value.copies));
const single = computed(() => question.value.copies.length === 1);
</script>

<template>
  <ConfirmationDialog
    :title="`${choice.skill.name} was edited in ${places}`"
    :again="choice.again"
    :confirm-label="question.confirmLabel"
    alternative-label="Keep the edits"
    @confirm="question.replace"
    @alternative="question.keep"
    @cancel="library.settle"
  >
    <p>
      Keep the edits and {{ places }} {{ single ? "goes" : "go" }} on using
      them. Loadout stops managing {{ single ? "that copy" : "those copies" }}.
    </p>
    <p>Or {{ question.replacing }}, which deletes the edits for good.</p>
  </ConfirmationDialog>
</template>
