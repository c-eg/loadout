<script setup lang="ts">
import OutlineIcon from "../../icons/OutlineIcon.vue";

defineProps<{
  label: string;
  expanded: boolean;
  tally?: string;
  // What its button does to the Skills in it. No button without one.
  action?: string;
  busy?: boolean;
}>();
const emit = defineEmits<{ toggle: []; act: [] }>();
</script>

<!-- A heading that opens and closes the Skills under it. -->
<template>
  <section class="band-group" :aria-label="label">
    <div class="band">
      <h2>
        <button
          type="button"
          class="band-name"
          :aria-expanded="expanded"
          @click="emit('toggle')"
        >
          <OutlineIcon name="chevron-right" class="disclosure-icon" />
          <span>{{ label }}</span>
        </button>
      </h2>
      <span v-if="tally" class="band-tally">{{ tally }}</span>
      <button
        v-if="action"
        type="button"
        class="secondary-button small-button"
        :aria-label="`${action} from ${label}`"
        :aria-disabled="busy || undefined"
        @click="emit('act')"
      >
        {{ action }}
      </button>
    </div>
    <ul v-if="expanded" :aria-label="label">
      <slot />
    </ul>
  </section>
</template>
