<script setup lang="ts">
import { useId } from "vue";
import type { Target } from "../../../shared/loadout-bridge";
import TargetIcon from "../icons/TargetIcon.vue";
import { useLibrary } from "./library-store";
import { countOn } from "./skill-places";

defineProps<{ current?: Target["id"] }>();
const emit = defineEmits<{
  show: [targetId: Target["id"] | undefined];
  manage: [];
}>();

const { skills, enabledTargets } = useLibrary();
const headingId = useId();
</script>

<template>
  <nav class="side" aria-label="Skills by AI tool">
    <div class="side-list">
      <button
        type="button"
        class="side-item"
        :aria-current="current ? undefined : 'page'"
        @click="emit('show', undefined)"
      >
        <span>All Skills</span>
        <span class="side-count">{{ skills.length }}</span>
      </button>
      <h2 :id="headingId" class="side-heading">AI tools</h2>
      <ul :aria-labelledby="headingId">
        <li v-for="target in enabledTargets" :key="target.id">
          <button
            type="button"
            class="side-item"
            :aria-current="current === target.id ? 'page' : undefined"
            @click="emit('show', target.id)"
          >
            <TargetIcon :id="target.id" />
            <span>{{ target.name }}</span>
            <span class="side-count">{{ countOn(skills, target) }}</span>
          </button>
        </li>
      </ul>
      <button
        type="button"
        class="secondary-button small-button side-more"
        @click="emit('manage')"
      >
        Add or remove AI tools
      </button>
    </div>
  </nav>
</template>
