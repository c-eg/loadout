<script setup lang="ts">
import { computed, useId, useTemplateRef, watch } from "vue";
import type { UnmanagedSkill } from "../../../shared/loadout-bridge";
import { handOffRowFocus } from "../focus-handoff";
import OutlineIcon from "../icons/OutlineIcon.vue";
import TargetIcon from "../icons/TargetIcon.vue";
import { focusScreenHeading } from "../screen-heading";
import { useLibrary } from "./library-store";

const { found, from } = defineProps<{
  // The same name in several AI tools, each with its own folder.
  found: UnmanagedSkill[];
  from: string;
}>();
const emit = defineEmits<{ back: [] }>();

const library = useLibrary();
const { busy } = library;
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const headingId = useId();

function focusHeading() {
  focusScreenHeading(heading.value);
}

defineExpose({ focusHeading });
// Deleting it from one AI tool, here or elsewhere, removes that row.
watch(
  () => found,
  () =>
    handOffRowFocus(
      root.value,
      ".skill-target",
      () => found.length > 0,
      focusHeading
    )
);
const description = computed(
  () => found.find((skill) => skill.description)?.description
);
</script>

<template>
  <article ref="root" class="detail" :aria-labelledby="headingId">
    <button
      type="button"
      class="secondary-button small-button back"
      @click="emit('back')"
    >
      <OutlineIcon name="chevron-right" />{{ from }}
    </button>
    <header>
      <h1 :id="headingId" ref="heading">{{ found[0]!.name }}</h1>
      <p v-if="description">{{ description }}</p>
    </header>
    <section :aria-labelledby="`${headingId}-found`">
      <h2 :id="`${headingId}-found`">Found in</h2>
      <ul class="skill-targets">
        <li
          v-for="skill in found"
          :key="skill.target.id"
          class="skill-target skill-target-found"
          :aria-label="skill.target.name"
        >
          <TargetIcon :id="skill.target.id" />
          <div class="skill-target-words">
            {{ skill.target.name }}
            <code class="small muted">{{ skill.folder }}</code>
          </div>
          <button
            type="button"
            class="secondary-button small-button"
            :aria-label="`Open folder for ${skill.name} in ${skill.target.name}`"
            @click="library.openUnmanagedSkill(skill)"
          >
            Open folder
          </button>
          <button
            type="button"
            class="secondary-button small-button destructive"
            :aria-label="`Delete… ${skill.name} from ${skill.target.name}`"
            :aria-disabled="busy || undefined"
            @click="library.deleteUnmanagedSkill(skill)"
          >
            Delete…
          </button>
        </li>
      </ul>
    </section>
  </article>
</template>
