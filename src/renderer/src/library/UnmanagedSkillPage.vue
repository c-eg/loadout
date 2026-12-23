<script setup lang="ts">
import { computed, useId, useTemplateRef } from "vue";
import type { UnmanagedSkill } from "../../../shared/loadout-bridge";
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
const heading = useTemplateRef("heading");
const headingId = useId();
defineExpose({ focusHeading: () => focusScreenHeading(heading.value) });
const description = computed(
  () => found.find((skill) => skill.description)?.description
);
</script>

<template>
  <article class="detail" :aria-labelledby="headingId">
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
    <p class="muted">Loadout didn’t add this Skill, so it never changes it.</p>
    <section :aria-labelledby="`${headingId}-found`">
      <h2 :id="`${headingId}-found`">Found in</h2>
      <ul class="places">
        <li
          v-for="skill in found"
          :key="skill.target.id"
          class="place unmanaged-place"
          :aria-label="skill.target.name"
        >
          <TargetIcon :id="skill.target.id" />
          <div class="place-words">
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
            @click="
              !busy && library.ask({ kind: 'delete-unmanaged-skill', skill })
            "
          >
            Delete…
          </button>
        </li>
      </ul>
    </section>
  </article>
</template>
