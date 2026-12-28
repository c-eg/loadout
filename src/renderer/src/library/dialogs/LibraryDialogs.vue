<script setup lang="ts">
import { computed } from "vue";
import {
  destinations,
  type Destination,
  type Target,
} from "../../../../shared/loadout-bridge";
import { countLabel } from "../../count-label";
import ConfirmationDialog from "../../dialogs/ConfirmationDialog.vue";
import { useDialogFocusRestoration } from "../../dialogs/restore-dialog-focus";
import { useLibrary } from "../library-store";
import { copyIn } from "../skill-places";
import { describeStaying } from "../store/change-messages";
import EditedCopiesDialog from "./EditedCopiesDialog.vue";
import RemoveFromLibraryDialog from "./RemoveFromLibraryDialog.vue";
import ResolveEditsDialog from "./ResolveEditsDialog.vue";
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
function anyModifiedIn(target: Target, skillNames: string[]) {
  return library.skills.value.some(
    (skill) =>
      skillNames.includes(skill.name) && copyIn(skill, target) === "modified"
  );
}
</script>

<!-- One dialog for each kind of question a change can leave. -->
<template>
  <ConfirmationDialog
    v-if="choice?.kind === 'replace-own-version'"
    :title="`${choice.target.name} already has its own ${choice.skill.name}`"
    :again="choice.again"
    confirm-label="Replace it"
    cancel-label="Keep it"
    @confirm="library.answer('delete')"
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
    @confirm="library.answer('delete')"
    @cancel="library.settle"
  >
    <p>
      That copy was modified outside Loadout. Turning it off deletes the
      modified copy for good.
    </p>
  </ConfirmationDialog>
  <ResolveEditsDialog
    v-else-if="choice?.kind === 'resolve-edits' && choice.copies.length > 1"
    :skill="choice.skill"
    :copies="choice.copies"
    :again="choice.again"
  />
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
    @confirm="library.answer('delete')"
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
    @confirm="library.answer('delete')"
    @cancel="library.settle"
  >
    <p>
      Loadout deletes the copies it put in {{ choice.target.name }}.
      {{ describeStaying(anyModifiedIn(choice.target, choice.among)) }}
    </p>
  </ConfirmationDialog>
  <StopManagingDialog
    v-else-if="choice?.kind === 'stop-managing'"
    :target="choice.target"
    :count="choice.skillNames.length"
    :modified="anyModifiedIn(choice.target, choice.skillNames)"
    @leave="library.answer('keep')"
    @remove="library.answer('delete')"
    @cancel="library.settle"
  />
</template>
