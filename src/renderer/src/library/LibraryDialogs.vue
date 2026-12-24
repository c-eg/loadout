<script setup lang="ts">
import { computed } from "vue";
import {
  destinations,
  type LibrarySkill,
  type Destination,
} from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";
import ConfirmationDialog from "../dialogs/ConfirmationDialog.vue";
import { useDialogFocusRestoration } from "../dialogs/restore-dialog-focus";
import { useLibrary } from "./library-store";
import type { PendingChoice } from "./pending-choice";
import { countOn, namesOf } from "./skill-places";
import { hasAvailableUpdate } from "./skill-status";
import StopManagingDialog from "./StopManagingDialog.vue";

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

function unedited({
  skills,
  edits,
}: Extract<PendingChoice, { kind: "update-all" }>) {
  return skills.filter(
    ({ name }) => !edits.some(({ skill }) => skill.name === name)
  );
}
function describeOthers(count: number) {
  if (!count) return undefined;
  return `Update the other ${count === 1 ? "one" : count}`;
}

function explainRemoval(skill: LibrarySkill) {
  const withCopy = (copy: "synced" | "modified" | "not-checked") =>
    skill.activeTargets.filter((target) => target.copy === copy);
  const removed = withCopy("synced");
  const edited = withCopy("modified");
  const unchecked = withCopy("not-checked");
  const sentences = [
    removed.length
      ? `Loadout also deletes its ${removed.length === 1 ? "copy" : "copies"} in ${namesOf(removed)}.`
      : "No AI tool is using a copy Loadout would delete.",
  ];
  if (edited.length)
    sentences.push(
      `The edited ${edited.length === 1 ? "copy" : "copies"} in ${namesOf(edited)} ${edited.length === 1 ? "stays" : "stay"} where ${edited.length === 1 ? "it is" : "they are"}.`
    );
  if (unchecked.length)
    sentences.push(
      `Loadout isn’t checking ${namesOf(unchecked)}, so any files there stay too.`
    );
  return sentences.join(" ");
}
</script>

<template>
  <ConfirmationDialog
    v-if="choice?.kind === 'replace-own-version'"
    :title="`${choice.target.name} already has its own ${choice.skill.name}`"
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
    confirm-label="Delete and turn off"
    @confirm="
      library.setSkillActive(choice.skill, choice.target, {
        active: false,
        deleteModifiedCopy: true,
      })
    "
    @cancel="library.settle"
  >
    <p>
      That copy was edited outside Loadout. Turning it off deletes it and the
      edits for good.
    </p>
  </ConfirmationDialog>
  <ConfirmationDialog
    v-else-if="choice?.kind === 'resolve-edits'"
    :title="`${choice.skill.name} was edited in ${namesOf(choice.targets)}`"
    :confirm-label="
      choice.updating ? 'Use the new version' : 'Use the Library version'
    "
    alternative-label="Keep the edits"
    @confirm="
      choice.updating && hasAvailableUpdate(choice.skill)
        ? library.updateReplacingEdits([choice.skill], [choice])
        : library.replaceEdits(choice.skill, choice.targets)
    "
    @alternative="
      choice.updating && hasAvailableUpdate(choice.skill)
        ? library.updateKeepingEdits(choice.skill, choice.targets)
        : library.keepEdits(choice.skill, choice.targets)
    "
    @cancel="library.settle"
  >
    <p>
      Keep the edits and {{ namesOf(choice.targets) }}
      {{ choice.targets.length === 1 ? "goes" : "go" }} on using them. Loadout
      stops managing
      {{ choice.targets.length === 1 ? "that copy" : "those copies" }}.
    </p>
    <p>
      Or
      {{
        choice.updating
          ? "use the new version"
          : "go back to the version in your Library"
      }}, which deletes the edits for good.
    </p>
  </ConfirmationDialog>
  <ConfirmationDialog
    v-else-if="choice?.kind === 'update-all'"
    :title="`${countLabel(choice.edits.length, 'Skill')} ${choice.edits.length === 1 ? 'was' : 'were'} edited outside Loadout`"
    :confirm-label="`Update all ${choice.skills.length}`"
    :alternative-label="describeOthers(unedited(choice).length)"
    @confirm="library.updateReplacingEdits(choice.skills, choice.edits)"
    @alternative="library.updateUnedited(unedited(choice))"
    @cancel="library.settle"
  >
    <ul class="dialog-list">
      <li v-for="{ skill, targets } in choice.edits" :key="skill.name">
        <b>{{ skill.name }}</b> in {{ namesOf(targets) }}
      </li>
    </ul>
    <p>Updating all {{ choice.skills.length }} deletes those edits for good.</p>
  </ConfirmationDialog>
  <ConfirmationDialog
    v-else-if="choice?.kind === 'remove-from-library'"
    :title="`Remove ${choice.skill.name} from your Library?`"
    confirm-label="Remove from Library"
    @confirm="library.removeFromLibrary(choice.skill)"
    @cancel="library.settle"
  >
    <p>{{ explainRemoval(choice.skill) }}</p>
  </ConfirmationDialog>
  <ConfirmationDialog
    v-else-if="choice?.kind === 'delete-unmanaged-skill'"
    :title="`Delete ${choice.skill.name} from ${choice.skill.target.name}?`"
    confirm-label="Delete"
    @confirm="library.deleteUnmanagedSkill(choice.skill)"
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
    :count="countOn(library.skills.value, choice.target)"
    @leave="library.keepCopiesAndStop(choice.target)"
    @remove="library.removeCopiesAndStop(choice.target)"
    @cancel="library.settle"
  />
</template>
