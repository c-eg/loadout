<script setup lang="ts">
import ConfirmationDialog from "../dialogs/ConfirmationDialog.vue";

defineProps<{
  skillName: string;
  targetName: string;
  installing?: boolean;
}>();

const emit = defineEmits<{
  cancel: [];
  skip: [];
  overwrite: [];
}>();

// Skipping a Target during installation continues with the remaining copies.
// Cancelling must abandon the entire installation, including earlier choices.
const installChoices = {
  alternativeLabel: "Skip that Target",
  defaultChoice: "alternative",
} as const;
const toggleChoices = { cancelLabel: "Skip that Target" };
</script>

<template>
  <ConfirmationDialog
    :title="`${targetName} already has an Unmanaged Skill named ${skillName}`"
    confirm-label="Overwrite unmanaged folder"
    v-bind="installing ? installChoices : toggleChoices"
    @confirm="emit('overwrite')"
    @alternative="emit('skip')"
    @cancel="installing ? emit('cancel') : emit('skip')"
  >
    <p>
      Loadout didn't install the {{ skillName }} folder in {{ targetName }}'s
      Skills Folder. Skip that Target to leave it as it is, or overwrite it with
      Loadout's copy of {{ skillName }}. Overwriting permanently deletes the
      files that are in that folder now.
    </p>
  </ConfirmationDialog>
</template>
