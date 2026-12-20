<script setup lang="ts">
import { computed } from "vue";
import type { SkillPreview } from "../../../shared/loadout-bridge";
import OutlineIcon from "../icons/OutlineIcon.vue";
import LibraryStatusNote from "./LibraryStatusNote.vue";
import ScriptSafetyNotice from "./ScriptSafetyNotice.vue";

const { skill } = defineProps<{
  skill: SkillPreview;
  showFolder?: boolean;
  descriptionId: string;
}>();

const fileCount = computed(() =>
  skill.files.length === 1 ? "1 file" : `${skill.files.length} files`
);
const scriptCount = computed(() =>
  skill.scriptFiles.length === 1
    ? "1 script"
    : `${skill.scriptFiles.length} scripts`
);
</script>

<template>
  <p :id="descriptionId" class="skill-description">{{ skill.description }}</p>
  <LibraryStatusNote :status="skill.libraryStatus" />
  <details class="skill-files">
    <summary
      :aria-label="`${fileCount} in ${skill.source.path || 'Repository root'}`"
    >
      <OutlineIcon name="chevron-right" class="disclosure-icon" />
      {{ fileCount }}
    </summary>
    <div class="skill-file-folder">
      Branch <code>{{ skill.source.branch }}</code>
    </div>
    <div v-if="showFolder" class="skill-file-folder">
      <OutlineIcon name="folder" />
      <code>{{ skill.source.path || "Repository root" }}</code>
    </div>
    <ul class="file-list" aria-label="Files">
      <li v-for="file in skill.files" :key="file">
        <code>{{ file }}</code>
      </li>
    </ul>
  </details>
  <details v-if="skill.scriptFiles.length" class="skill-scripts">
    <summary>
      <OutlineIcon name="chevron-right" class="disclosure-icon" />
      <span :id="descriptionId + '-scripts'"
        >AI tools may run <strong>{{ scriptCount }}</strong> on your
        computer</span
      >
      <span class="visually-hidden">{{
        " (" +
        (showFolder ? skill.name : skill.source.path || "Repository root") +
        ")"
      }}</span>
    </summary>
    <ScriptSafetyNotice :script-files="skill.scriptFiles" compact />
  </details>
</template>
