<script setup lang="ts">
import { useId } from "vue";
import OutlineIcon from "../../icons/OutlineIcon.vue";
import type { StatusLabel } from "../skill-targets";

const {
  name,
  description,
  status,
  statusId = useId(),
} = defineProps<{
  name: string;
  description?: string;
  status?: StatusLabel;
  // For a switch beside this one that the status describes too.
  statusId?: string;
  chevron?: boolean;
}>();
const emit = defineEmits<{ open: [] }>();
const aboutId = useId();
</script>

<!-- The button is the name alone. Its click area covers everything here. -->
<template>
  <div class="skill-open">
    <span class="skill-words">
      <button
        type="button"
        class="skill-name"
        :aria-describedby="
          [description && aboutId, status && statusId]
            .filter(Boolean)
            .join(' ') || undefined
        "
        @click="emit('open')"
      >
        {{ name }}
      </button>
      <span v-if="description" :id="aboutId" class="skill-about">{{
        description
      }}</span>
    </span>
    <span
      v-if="status"
      :id="statusId"
      class="skill-status"
      :data-tone="status.tone"
      >{{ status.text }}</span
    >
    <OutlineIcon v-if="chevron" name="chevron-right" />
  </div>
</template>
