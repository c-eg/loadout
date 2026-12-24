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
import { countOn, editedIn, isEdited, namesOf } from "./skill-places";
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

// The same question, whether or not an update follows.
const aboutEdits = computed(() => {
  const { value } = choice;
  if (value?.kind === "resolve-edits") {
    const { skill, copy } = value;
    return {
      skill,
      copies: [copy],
      confirmLabel: "Use the Library version",
      replacing: "go back to the version in your Library",
      replace: () => library.replaceEdits(skill, copy),
      keep: () => library.keepEdits(skill, copy),
    };
  }
  if (value?.kind !== "update-edited") return undefined;
  const { skill } = value;
  return {
    skill,
    copies: editedIn(skill),
    confirmLabel: "Use the new version",
    replacing: "use the new version",
    replace: () => library.installUpdates([skill], "replace"),
    keep: () => library.installUpdates([skill], "keep"),
  };
});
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
  <ConfirmationDialog
    v-else-if="aboutEdits"
    :title="`${aboutEdits.skill.name} was edited in ${namesOf(aboutEdits.copies)}`"
    :again="choice?.again"
    :confirm-label="aboutEdits.confirmLabel"
    alternative-label="Keep the edits"
    @confirm="aboutEdits.replace"
    @alternative="aboutEdits.keep"
    @cancel="library.settle"
  >
    <p>
      Keep the edits and {{ namesOf(aboutEdits.copies) }}
      {{ aboutEdits.copies.length === 1 ? "goes" : "go" }} on using them.
      Loadout stops managing
      {{ aboutEdits.copies.length === 1 ? "that copy" : "those copies" }}.
    </p>
    <p>Or {{ aboutEdits.replacing }}, which deletes the edits for good.</p>
  </ConfirmationDialog>
  <ConfirmationDialog
    v-else-if="choice?.kind === 'update-all'"
    :title="`${countLabel(choice.skills.filter(isEdited).length, 'Skill')} ${choice.skills.filter(isEdited).length === 1 ? 'was' : 'were'} edited outside Loadout`"
    :again="choice.again"
    :confirm-label="`Update all ${choice.skills.length}`"
    :alternative-label="
      describeOthers(choice.skills.filter((skill) => !isEdited(skill)).length)
    "
    @confirm="library.installUpdates(choice.skills, 'replace')"
    @alternative="
      library.installUpdates(choice.skills.filter((skill) => !isEdited(skill)))
    "
    @cancel="library.settle"
  >
    <ul class="dialog-list">
      <li v-for="skill in choice.skills.filter(isEdited)" :key="skill.name">
        <b>{{ skill.name }}</b> in {{ namesOf(editedIn(skill)) }}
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
    :count="countOn(library.skills.value, choice.target)"
    @leave="library.keepCopiesAndStop(choice.target)"
    @remove="library.removeCopiesAndStop(choice.target)"
    @cancel="library.settle"
  />
</template>
