<script setup lang="ts">
import type { SkillPreview } from "../../../shared/loadout-bridge";
import OutlineIcon from "../icons/OutlineIcon.vue";
import LibraryStatusNote from "./LibraryStatusNote.vue";
import ScriptSafetyNotice from "./ScriptSafetyNotice.vue";

defineProps<{
  skill: SkillPreview;
  showFolder?: boolean;
}>();
</script>

<template>
  <p class="skill-description">{{ skill.description }}</p>
  <code v-if="showFolder && skill.source.path !== ''" class="skill-folder">
    {{ skill.source.path }}
  </code>
  <LibraryStatusNote :status="skill.libraryStatus" />
  <ScriptSafetyNotice :script-files="skill.scriptFiles" />
  <details class="skill-files">
    <summary>
      <OutlineIcon name="chevron-right" class="disclosure-icon" />
      {{ skill.files.length === 1 ? "1 file" : `${skill.files.length} files` }}
    </summary>
    <ul class="file-list" aria-label="Files">
      <li v-for="file in skill.files" :key="file">
        <code>{{ file }}</code>
      </li>
    </ul>
  </details>
</template>
