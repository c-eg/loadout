<script setup lang="ts">
import { useId } from "vue";
import type { UnmanagedSkill } from "../../../shared/loadout-bridge";
import OutlineIcon from "../icons/OutlineIcon.vue";

defineProps<{
  skills: UnmanagedSkill[];
  hasLibrarySearch: boolean;
  busy: boolean;
}>();

const emit = defineEmits<{
  open: [skill: UnmanagedSkill];
  remove: [skill: UnmanagedSkill];
}>();

const headingId = useId();
</script>

<template>
  <section class="unmanaged-skills" :aria-labelledby="headingId">
    <div>
      <h2 :id="headingId">Unmanaged Skills</h2>
      <p class="unmanaged-intro">
        {{
          hasLibrarySearch
            ? "These Skills are outside your Library search."
            : "Skills in your AI tools’ folders that Loadout didn't install."
        }}
        Loadout leaves them alone unless you remove them.
      </p>
    </div>
    <ul class="skill-list">
      <li
        v-for="skill in skills"
        :key="`${skill.target.id}/${skill.name}`"
        class="skill-row"
        :aria-label="`${skill.name} in ${skill.target.name}`"
      >
        <div class="skill-details">
          <span class="skill-name">
            {{ skill.name }}
            <span class="unmanaged-badge">Unmanaged</span>
          </span>
          <span class="skill-source">In {{ skill.target.name }}</span>
          <code class="skill-folder">{{ skill.folder }}</code>
        </div>
        <div class="unmanaged-actions">
          <button
            type="button"
            class="secondary-button"
            :aria-label="`Open folder for ${skill.name} in ${skill.target.name}`"
            :aria-disabled="busy || undefined"
            @click="!busy && emit('open', skill)"
          >
            <OutlineIcon name="folder" />
            Open folder
          </button>
          <button
            type="button"
            class="secondary-button"
            :aria-label="`Remove ${skill.name} from ${skill.target.name}`"
            :aria-disabled="busy || undefined"
            @click="!busy && emit('remove', skill)"
          >
            <OutlineIcon name="trash" />
            Remove
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>
