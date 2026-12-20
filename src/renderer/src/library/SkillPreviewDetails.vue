<script setup lang="ts">
import { useId } from "vue";
import type { SkillPreview } from "../../../shared/loadout-bridge";
import LibraryStatusNote from "./LibraryStatusNote.vue";
import ScriptSafetyNotice from "./ScriptSafetyNotice.vue";
import SourceFacts from "./SourceFacts.vue";

defineProps<{
  preview: SkillPreview;
}>();

const nameId = useId();
const filesHeadingId = useId();
</script>

<template>
  <section class="skill-preview" :aria-labelledby="nameId">
    <h2 :id="nameId" class="skill-preview-name">{{ preview.name }}</h2>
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
