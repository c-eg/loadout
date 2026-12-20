<script setup lang="ts">
import { useId } from "vue";
import type { SkillPreview } from "../../../shared/loadout-bridge";
import LibraryStatusNote from "./LibraryStatusNote.vue";
import ScriptSafetyNotice from "./ScriptSafetyNotice.vue";
import SourceFacts from "./SourceFacts.vue";

defineProps<{
  preview: SkillPreview;
  libraryOnly: boolean;
}>();

const nameId = useId();
const filesHeadingId = useId();
</script>

<template>
  <section class="skill-preview" :aria-labelledby="nameId">
    <div class="skill-group-header">
      <h2 :id="nameId" class="skill-preview-name">{{ preview.name }}</h2>
      <span class="library-only-mark" v-if="libraryOnly">Library only</span>
    </div>
    <p class="skill-preview-description">{{ preview.description }}</p>
    <SourceFacts :source="preview.source" />
    <LibraryStatusNote :status="preview.libraryStatus" />
    <ScriptSafetyNotice :script-files="preview.scriptFiles" />
    <h3 :id="filesHeadingId" class="file-list-title">Files</h3>
    <ul class="file-list" :aria-labelledby="filesHeadingId">
      <li v-for="file in preview.files" :key="file">
        <code>{{ file }}</code>
      </li>
    </ul>
  </section>
</template>
