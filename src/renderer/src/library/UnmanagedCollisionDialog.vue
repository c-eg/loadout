<script setup lang="ts">
import ConfirmationDialog from "../dialogs/ConfirmationDialog.vue";

defineProps<{
  skillName: string;
  targetName: string;
}>();

const emit = defineEmits<{
  skip: [];
  overwrite: [];
}>();
</script>

<template>
  <ConfirmationDialog
    :title="`${targetName} already has an Unmanaged Skill named ${skillName}`"
    confirm-label="Overwrite unmanaged folder"
    cancel-label="Skip this AI tool"
    @confirm="emit('overwrite')"
    @cancel="emit('skip')"
  >
    <p>
      Loadout didn't install the {{ skillName }} folder in {{ targetName }}'s
      Skills Folder. Skip this AI tool to leave it as it is, or overwrite it
      with Loadout's copy of {{ skillName }}. Overwriting permanently deletes
      the files that are in that folder now.
    </p>
  </ConfirmationDialog>
</template>
