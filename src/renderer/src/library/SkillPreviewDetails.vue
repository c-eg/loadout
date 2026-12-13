<script setup lang="ts">
import { useId } from "vue";
import type { SkillPreview } from "../../../shared/loadout-bridge";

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
    <dl class="skill-facts">
      <dt>Source</dt>
      <dd>{{ preview.source.repository }}</dd>
      <dt>Branch</dt>
      <dd>{{ preview.source.branch }}</dd>
    </dl>
    <div
      v-if="preview.scriptFiles.length > 0"
      role="note"
      class="safety-notice"
    >
      <p class="safety-notice-title">This Skill includes scripts</p>
      <p>
        AI tools that use this Skill may run these files on your computer. Only
        install Skills from Sources you trust.
      </p>
      <ul class="file-list" aria-label="Scripts">
        <li v-for="file in preview.scriptFiles" :key="file">
          <code>{{ file }}</code>
        </li>
      </ul>
    </div>
    <h3 :id="filesHeadingId" class="file-list-title">Files</h3>
    <ul class="file-list" :aria-labelledby="filesHeadingId">
      <li v-for="file in preview.files" :key="file">
        <code>{{ file }}</code>
      </li>
    </ul>
  </section>
</template>
