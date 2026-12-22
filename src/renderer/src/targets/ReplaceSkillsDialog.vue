<script setup lang="ts">
import { computed, ref } from "vue";
import { countLabel } from "../count-label";
import ConfirmationDialog from "../dialogs/ConfirmationDialog.vue";

const { targetName, skillNames } = defineProps<{
  targetName: string;
  skillNames: string[];
}>();
const emit = defineEmits<{ replace: [skillNames: string[]]; keep: [] }>();

const single = computed(() => skillNames.length === 1);
const replacing = ref<string[]>([]);
const all = computed({
  get: () => replacing.value.length === skillNames.length,
  set(checked) {
    replacing.value = checked ? [...skillNames] : [];
  },
});
</script>

<template>
  <ConfirmationDialog
    class="choice-dialog"
    :title="
      single
        ? `${targetName} already has its own ${skillNames[0]}`
        : `${targetName} already has its own versions of ${skillNames.length} Skills`
    "
    :confirm-label="
      replacing.length
        ? `Replace ${countLabel(replacing.length, 'folder')}`
        : 'Replace'
    "
    :confirm-disabled="!replacing.length"
    :cancel-label="single ? 'Keep it' : 'Keep them all'"
    @confirm="emit('replace', [...replacing])"
    @cancel="emit('keep')"
  >
    <p v-if="single">
      Loadout didn't install it, so it was left alone. Check it to replace it
      with the version in your Library. That permanently deletes everything in
      its folder.
    </p>
    <p v-else>
      Loadout didn't install these, so they were left alone. Check any you want
      to replace with the version in your Library. That permanently deletes
      everything in those folders.
    </p>
    <template #choices>
      <div role="group" aria-label="Skills to replace" class="dialog-checklist">
        <label v-if="!single">
          <input
            v-model="all"
            type="checkbox"
            :indeterminate="replacing.length > 0 && !all"
            autofocus
          />
          <span>Replace all</span>
        </label>
        <label v-for="name in skillNames" :key="name">
          <input
            v-model="replacing"
            type="checkbox"
            :value="name"
            :aria-label="`${name}, replace in ${targetName}`"
            :autofocus="single"
          />
          <span>{{ name }}</span>
          <small>{{ replacing.includes(name) ? "Replace" : "Keep" }}</small>
        </label>
      </div>
    </template>
  </ConfirmationDialog>
</template>
