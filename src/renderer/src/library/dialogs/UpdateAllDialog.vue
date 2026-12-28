<script setup lang="ts">
import { computed } from "vue";
import { countLabel } from "../../count-label";
import ConfirmationDialog from "../../dialogs/ConfirmationDialog.vue";
import { useLibrary } from "../library-store";
import { editedIn, isEdited, namesOf } from "../skill-places";
import type { UpdatableSkill } from "../skill-status";

const { skills } = defineProps<{
  // Some of them have edits.
  skills: UpdatableSkill[];
  again?: boolean;
}>();
const library = useLibrary();

const edited = computed(() => skills.filter(isEdited));
const others = computed(() => skills.filter((skill) => !isEdited(skill)));
const title = computed(() => {
  const { length } = edited.value;
  return `${countLabel(length, "Skill")} ${length === 1 ? "was" : "were"} modified outside Loadout`;
});
const modifiedCopies = computed(() =>
  edited.value.flatMap(editedIn).length === 1
    ? "modified copy"
    : "modified copies"
);
const othersLabel = computed(() => {
  const { length } = others.value;
  if (!length) return undefined;
  return `Update the other ${length === 1 ? "one" : length}`;
});
</script>

<template>
  <ConfirmationDialog
    :title="title"
    :again="again"
    :confirm-label="`Update all ${skills.length}`"
    :alternative-label="othersLabel"
    @confirm="library.answer('delete')"
    @alternative="library.answer('keep')"
    @cancel="library.settle"
  >
    <ul class="dialog-list">
      <li v-for="skill in edited" :key="skill.name">
        <b>{{ skill.name }}</b> in {{ namesOf(editedIn(skill)) }}
      </li>
    </ul>
    <p>
      Updating all {{ skills.length }} deletes the {{ modifiedCopies }} for
      good.
    </p>
  </ConfirmationDialog>
</template>
