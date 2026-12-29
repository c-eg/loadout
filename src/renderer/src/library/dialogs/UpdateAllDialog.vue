<script setup lang="ts">
import { computed } from "vue";
import { countLabel } from "../../count-label";
import ConfirmationDialog from "../../dialogs/ConfirmationDialog.vue";
import { useLibrary } from "../library-store";
import { isModified, modifiedIn, namesOf } from "../skill-targets";
import type { UpdatableSkill } from "../skill-status";

const { skills } = defineProps<{
  // Some of them are modified.
  skills: UpdatableSkill[];
  again?: boolean;
}>();
const library = useLibrary();

const modifiedSkills = computed(() => skills.filter(isModified));
const title = computed(() => {
  const { length } = modifiedSkills.value;
  return `${countLabel(length, "Skill")} ${length === 1 ? "was" : "were"} modified outside Loadout`;
});
const modifiedCopies = computed(() =>
  modifiedSkills.value.flatMap(modifiedIn).length === 1
    ? "modified copy"
    : "modified copies"
);
// Nothing would be left to update without them.
const exceptModified = computed(() =>
  modifiedSkills.value.length < skills.length
    ? "Update all except modified"
    : undefined
);
</script>

<template>
  <ConfirmationDialog
    :title="title"
    :again="again"
    confirm-label="Update all"
    :alternative-label="exceptModified"
    @confirm="library.answer('delete')"
    @alternative="library.answer('keep')"
    @cancel="library.settle"
  >
    <ul class="dialog-list">
      <li v-for="skill in modifiedSkills" :key="skill.name">
        <b>{{ skill.name }}</b> in {{ namesOf(modifiedIn(skill)) }}
      </li>
    </ul>
    <p>Updating all deletes the {{ modifiedCopies }} for good.</p>
  </ConfirmationDialog>
</template>
