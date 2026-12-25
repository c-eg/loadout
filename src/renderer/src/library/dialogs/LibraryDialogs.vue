<script setup lang="ts">
import { computed } from "vue";
import {
  destinations,
  type Destination,
} from "../../../../shared/loadout-bridge";
import { countLabel } from "../../count-label";
import ConfirmationDialog from "../../dialogs/ConfirmationDialog.vue";
import { useDialogFocusRestoration } from "../../dialogs/restore-dialog-focus";
import { useLibrary } from "../library-store";
import EditedCopiesDialog from "./EditedCopiesDialog.vue";
import RemoveFromLibraryDialog from "./RemoveFromLibraryDialog.vue";
import StopManagingDialog from "./StopManagingDialog.vue";
import UpdateAllDialog from "./UpdateAllDialog.vue";

const { screen, focusFallback } = defineProps<{
  screen: Destination;
  focusFallback: () => void;
}>();

const library = useLibrary();
for (const { id } of destinations)
  useDialogFocusRestoration(
    () => library.phaseOn(id),
    () => screen === id,
    () => focusFallback()
  );
const choice = computed(() => library.choiceOn(screen));
</script>

<!-- One dialog for each kind of question a change can leave. -->
<template>
  <ConfirmationDialog
    v-if="choice?.kind === 'replace-own-version'"
    :title="`${choice.target.name} already has its own ${choice.skill.name}`"
    :again="choice.again"
    confirm-label="Replace it"
    cancel-label="Keep it"
    @confirm="
      library.setSkillActive(choice.skill, choice.target, {
        active: true,
        replacing: choice.version,
      })
    "
    @cancel="library.settle"
  >
    <p>
      Loadout didn’t add that one. Replacing it deletes everything in its folder
      for good and puts the version from your Library there.
    </p>
  </ConfirmationDialog>
  <ConfirmationDialog
    v-else-if="choice?.kind === 'turn-off-edited'"
    :title="`Turn off ${choice.skill.name} in ${choice.target.name}?`"
    :again="choice.again"
    confirm-label="Delete and turn off"
    @confirm="
      library.setSkillActive(choice.skill, choice.target, {
        active: false,
        deleting: choice.version,
      })
    "
    @cancel="library.settle"
  >
    <p>
      That copy was edited outside Loadout. Turning it off deletes it and the
      edits for good.
    </p>
  </ConfirmationDialog>
  <EditedCopiesDialog
    v-else-if="
      choice?.kind === 'resolve-edits' || choice?.kind === 'update-edited'
    "
    :choice="choice"
  />
  <UpdateAllDialog
    v-else-if="choice?.kind === 'update-all'"
    :skills="choice.skills"
    :again="choice.again"
  />
  <RemoveFromLibraryDialog
    v-else-if="choice?.kind === 'remove-from-library'"
    :skill="choice.skill"
  />
  <ConfirmationDialog
    v-else-if="choice?.kind === 'delete-unmanaged-skill'"
    :title="`Delete ${choice.skill.name} from ${choice.skill.target.name}?`"
    :again="choice.again"
    confirm-label="Delete"
    @confirm="library.deleteUnmanagedSkill(choice.skill, choice.version)"
    @cancel="library.settle"
  >
    <p>
      This deletes <code>{{ choice.skill.folder }}</code> from your computer for
      good. Loadout didn’t add this Skill, so it can’t put it back.
    </p>
  </ConfirmationDialog>
  <ConfirmationDialog
    v-else-if="choice?.kind === 'turn-off-skills'"
    :title="`Turn off ${countLabel(choice.skillNames.length, 'Skill')} in ${choice.target.name}?`"
    :confirm-label="`Turn off ${countLabel(choice.skillNames.length, 'Skill')}`"
    @confirm="library.turnOffSkills(choice.target, choice.skillNames)"
    @cancel="library.settle"
  >
    <p>
      Loadout deletes the copies it put in {{ choice.target.name }}. Edited
      copies stay, and so does everything in your Library.
    </p>
  </ConfirmationDialog>
  <StopManagingDialog
    v-else-if="choice?.kind === 'stop-managing'"
    :target="choice.target"
    :count="choice.skillNames.length"
    @leave="library.keepCopiesAndStop(choice.target)"
    @remove="library.removeCopiesAndStop(choice.target, choice.skillNames)"
    @cancel="library.settle"
  />
</template>
