<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from "vue";
import GitHubLink from "../../github/GitHubLink.vue";
import OutlineIcon from "../../icons/OutlineIcon.vue";
import {
  savingLabel,
  type InstallJob,
  type PendingSkill,
} from "../skill-installs";
import { useRowProgress, useRowVisibility } from "./pending-row";

const { row, first } = defineProps<{
  row: PendingSkill;
  // The first of its install, which explains a failure for all of them.
  first: boolean;
  busy: boolean;
}>();
defineEmits<{ review: [job: InstallJob]; dismiss: [job: InstallJob] }>();

const statusId = useId();
const { state, files, percentage } = useRowProgress(() => row);
useRowVisibility(useTemplateRef("element"), () => row);

const stage = computed(() => row.job.stage);
// Moving an existing error after filtering mustn't announce it again.
const announceFailure = ref(false);
watch(stage, (next) => {
  announceFailure.value = next.kind === "failed" && !next.notified && first;
});
watch(
  () => first,
  () => {
    announceFailure.value = false;
  }
);
</script>

<template>
  <li
    ref="element"
    class="skill-row pending-skill"
    :aria-label="
      (state === 'failed' ? 'Failed to add ' : 'Adding ') + row.skill.name
    "
    :aria-describedby="statusId"
    :data-state="state"
    :data-skill="row.skill.name"
  >
    <div class="pending-line">
      <span class="skill-words">
        <span class="skill-name">{{ row.skill.name }}</span>
        <span class="skill-about">{{ row.skill.description }}</span>
      </span>
      <span :id="statusId" class="skill-status">
        <template v-if="state === 'downloading'">
          <progress
            :aria-label="'Files downloaded for ' + row.skill.name"
            :value="files"
            :max="row.skill.files.length"
          />
          {{ percentage }}%
        </template>
        <template v-else-if="state === 'queued'">Waiting</template>
        <template v-else-if="state === 'downloaded'">Downloaded</template>
        <template v-else-if="state === 'placing'">{{
          savingLabel(row.job.batch)
        }}</template>
        <template v-else-if="state === 'refreshing'">Almost done…</template>
        <template v-else-if="state === 'failed'">Couldn’t add it</template>
        <template v-else>Starting…</template>
      </span>
      <OutlineIcon
        v-if="state === 'failed'"
        name="error"
        class="pending-failed"
      />
      <OutlineIcon
        v-else-if="state !== 'queued' && state !== 'downloaded'"
        name="refresh"
        class="spinning"
      />
    </div>
    <div
      v-if="stage.kind === 'failed' && first"
      :role="announceFailure ? 'alert' : undefined"
      class="error-message"
    >
      <p>{{ stage.message }}</p>
      <GitHubLink v-if="stage.ssoUrl" :url="stage.ssoUrl">
        Authorize GitHub CLI
      </GitHubLink>
      <div class="notice-actions">
        <button
          type="button"
          class="secondary-button small-button"
          :aria-label="'Try again: ' + row.skill.name"
          :aria-disabled="busy || undefined"
          @click="!busy && $emit('review', row.job)"
        >
          Try again
        </button>
        <button
          type="button"
          class="secondary-button small-button"
          :aria-label="
            'Dismiss: ' +
            row.job.batch.skills.map((skill) => skill.name).join(', ')
          "
          :aria-disabled="busy || undefined"
          @click="!busy && $emit('dismiss', row.job)"
        >
          Dismiss
        </button>
      </div>
    </div>
  </li>
</template>
