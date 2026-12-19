<script setup lang="ts">
import { computed } from "vue";
import type { SkillPreview } from "../../../shared/loadout-bridge";
import OutlineIcon from "../icons/OutlineIcon.vue";
import LibraryStatusNote from "./LibraryStatusNote.vue";
import ScriptSafetyNotice from "./ScriptSafetyNotice.vue";

const { skill } = defineProps<{
  skill: SkillPreview;
  showFolder?: boolean;
  descriptionId?: string;
}>();

const fileCount = computed(() =>
  skill.files.length === 1 ? "1 file" : `${skill.files.length} files`
);
</script>

<template>
  <p :id="descriptionId" class="skill-description">{{ skill.description }}</p>
  <code v-if="showFolder && skill.source.path !== ''" class="skill-folder">
    {{ skill.source.path }}
  </code>
  <LibraryStatusNote :status="skill.libraryStatus" />
  <ScriptSafetyNotice :script-files="skill.scriptFiles" />
  <details class="skill-files">
    <summary
      :aria-label="`${fileCount} in ${skill.source.path || 'Repository root'}`"
    >
      <OutlineIcon name="chevron-right" class="disclosure-icon" />
      {{ fileCount }}
    </summary>
    <ul class="file-list" aria-label="Files">
      <li v-for="file in skill.files" :key="file">
        <code>{{ file }}</code>
      </li>
    </ul>
  </details>
</template>
