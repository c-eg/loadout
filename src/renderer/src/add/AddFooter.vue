<script setup lang="ts">
import { useId, useTemplateRef } from "vue";
import type { ExistingFolders } from "./existing-folders";
import { usePinnedFooter } from "./pinned-footer";

const { folders } = defineProps<{
  summary: string;
  label: string;
  blocked: boolean;
  adding: boolean;
  folders: ExistingFolders;
}>();
const emit = defineEmits<{ add: [event: MouseEvent] }>();

const { look, lookAgain, replacing, undecided } = folders;
const pinned = usePinnedFooter(useTemplateRef("foot"));
const summaryId = useId();
const mainAction = useTemplateRef("mainAction");
defineExpose({ mainAction });
</script>

<!-- What the button would do, right beside it. -->
<template>
  <footer ref="foot" class="add-foot" :class="{ pinned }">
    <template v-if="look.kind === 'failed'">
      <p :id="summaryId" role="alert" class="error-message">
        {{ look.message }}
      </p>
      <button
        ref="mainAction"
        type="button"
        class="secondary-button"
        @click="lookAgain"
      >
        Try again
      </button>
    </template>
    <template v-else>
      <p
        :id="summaryId"
        class="small"
        :class="replacing.length && !undecided.length ? 'danger-text' : 'muted'"
      >
        {{ summary }}
      </p>
      <button
        ref="mainAction"
        type="button"
        :class="replacing.length ? 'danger-button' : 'primary-button'"
        :aria-describedby="summaryId"
        :disabled="blocked"
        :aria-disabled="adding || look.kind === 'looking' || undefined"
        @click="look.kind === 'ready' && emit('add', $event)"
      >
        {{ label }}
      </button>
    </template>
  </footer>
</template>
