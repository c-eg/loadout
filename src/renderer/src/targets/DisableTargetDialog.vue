<script setup lang="ts">
import { ref, useId } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import ConfirmationDialog from "../dialogs/ConfirmationDialog.vue";

const { target } = defineProps<{ target: Target }>();
const emit = defineEmits<{
  keep: [];
  deleteUnchanged: [];
  cancel: [];
}>();
const choice = ref<"keep" | "delete">("keep");
const groupId = useId();
</script>

<template>
  <ConfirmationDialog
    class="disable-target-dialog"
    :title="`Stop managing Skills for ${target.name}?`"
    :confirm-label="
      choice === 'keep'
        ? 'Stop and keep files'
        : 'Stop and delete unchanged copies'
    "
    :confirm-style="choice === 'keep' ? 'primary' : 'danger'"
    @confirm="choice === 'delete' ? emit('deleteUnchanged') : emit('keep')"
    @cancel="emit('cancel')"
  >
    <p>
      Loadout will stop managing {{ target.managedSkillCount }}
      {{ target.managedSkillCount === 1 ? "Skill" : "Skills" }} for
      {{ target.name }}. Your Library stays intact.
    </p>
    <template #choices>
      <div role="radiogroup" :aria-labelledby="groupId" class="disable-choices">
        <span :id="groupId">What happens to the files?</span>
        <label>
          <input
            v-model="choice"
            type="radio"
            :name="groupId"
            value="keep"
            autofocus
            :aria-labelledby="`${groupId}-keep`"
            :aria-describedby="`${groupId}-keep-description`"
          />
          <span :id="`${groupId}-keep`">Keep all files</span>
          <span :id="`${groupId}-keep-description`">
            Loadout will leave the {{ target.name }} Skills Folder as it is and
            stop checking these copies.
          </span>
        </label>
        <label>
          <input
            v-model="choice"
            type="radio"
            :name="groupId"
            value="delete"
            :aria-labelledby="`${groupId}-delete`"
            :aria-describedby="`${groupId}-delete-description`"
          />
          <span :id="`${groupId}-delete`">Delete unchanged copies</span>
          <span :id="`${groupId}-delete-description`">
            Delete only copies that still match what Loadout installed. Modified
            copies and Unmanaged Skills stay.
          </span>
        </label>
      </div>
    </template>
  </ConfirmationDialog>
</template>
