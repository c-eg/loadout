<script setup lang="ts">
import { computed } from "vue";
import ConfirmationDialog from "../../dialogs/ConfirmationDialog.vue";
import { useLibrary } from "../library-store";
import type { PendingChoice } from "../pending-choice";
import { modifiedIn, namesOf } from "../skill-targets";

const { choice } = defineProps<{
  choice: Extract<
    PendingChoice,
    { kind: "resolve-modified" | "update-modified" }
  >;
}>();
const library = useLibrary();

// The same question, whether or not an update follows.
const question = computed(() => {
  if (choice.kind === "resolve-modified") {
    return { copies: choice.copies, version: "the version in your Library" };
  }

  return { copies: modifiedIn(choice.skill), version: "the new version" };
});
const targetNames = computed(() => namesOf(question.value.copies));
const words = computed(() =>
  question.value.copies.length === 1
    ? { it: "it", copies: "copy", those: "that copy" }
    : { it: "them", copies: "copies", those: "those copies" }
);
</script>

<template>
  <ConfirmationDialog
    :title="`${choice.skill.name} was modified in ${targetNames}`"
    :again="choice.again"
    :confirm-label="`Replace ${words.it}`"
    :alternative-label="`Keep ${words.it}`"
    @confirm="library.answer('delete')"
    @alternative="library.answer('keep')"
    @cancel="library.settle"
  >
    <p>
      Replacing {{ words.it }} with {{ question.version }} deletes the modified
      {{ words.copies }} for good. If you keep {{ words.it }}, Loadout stops
      updating {{ words.those }}.
    </p>
  </ConfirmationDialog>
</template>
