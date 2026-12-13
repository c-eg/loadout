<script setup lang="ts">
import { useId } from "vue";
import type {
  SkillPreview,
  SourcePreview,
} from "../../../shared/loadout-bridge";
import LibraryStatusNote from "./LibraryStatusNote.vue";
import ScriptSafetyNotice from "./ScriptSafetyNotice.vue";
import { sourceLocation } from "./skill-source";
import SourceFacts from "./SourceFacts.vue";

defineProps<{
  preview: SourcePreview;
  disabled: boolean;
}>();

const pickedSkillNames = defineModel<string[]>({ required: true });

const rejectedHeadingId = useId();

function canPick(skill: SkillPreview): boolean {
  return skill.libraryStatus.kind === "not-in-library";
}
</script>

<template>
  <SourceFacts :source="preview" />
  <fieldset
    v-if="preview.skills.length > 0"
    class="skill-checklist"
    :disabled="disabled"
  >
    <legend>Skills in {{ sourceLocation(preview) }}</legend>
    <ul class="skill-choices">
      <li
        v-for="skill in preview.skills"
        :key="skill.name"
        class="skill-choice"
        :aria-label="skill.name"
      >
        <label class="skill-choice-label">
          <input
            v-model="pickedSkillNames"
            type="checkbox"
            :value="skill.name"
            :disabled="!canPick(skill)"
          />
          <span class="skill-name">{{ skill.name }}</span>
        </label>
        <p class="skill-description">{{ skill.description }}</p>
        <code class="skill-folder">{{ skill.source.path }}</code>
        <LibraryStatusNote :status="skill.libraryStatus" />
        <ScriptSafetyNotice :script-files="skill.scriptFiles" />
        <details class="skill-files">
          <summary>
            {{
              skill.files.length === 1
                ? "1 file"
                : `${skill.files.length} files`
            }}
          </summary>
          <ul class="file-list" aria-label="Files">
            <li v-for="file in skill.files" :key="file">
              <code>{{ file }}</code>
            </li>
          </ul>
        </details>
      </li>
    </ul>
  </fieldset>
  <section
    v-if="preview.rejectedFolders.length > 0"
    class="rejected-folders"
    :aria-labelledby="rejectedHeadingId"
  >
    <h3 :id="rejectedHeadingId" class="file-list-title">
      Folders loadout can't install
    </h3>
    <ul class="file-list">
      <li v-for="folder in preview.rejectedFolders" :key="folder.path">
        <code>{{ folder.path }}</code>: {{ folder.problem }}
      </li>
    </ul>
  </section>
</template>
