<script setup lang="ts">
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  useId,
  useTemplateRef,
  watch,
} from "vue";
import OutlineIcon from "../icons/OutlineIcon.vue";
import {
  savingLabel,
  type PendingSkill,
  type InstallJob,
} from "./skill-installs";
const { row, first } = defineProps<{
  row: PendingSkill;
  first: boolean;
  busy: boolean;
}>();
defineEmits<{ review: [job: InstallJob]; dismiss: [job: InstallJob] }>();
const element = useTemplateRef("element");
let observer: IntersectionObserver | undefined;
onMounted(() => {
  if (!window.IntersectionObserver) {
    row.job.visible.add(row.skill.name);
    return;
  }
  observer = new IntersectionObserver(
    ([entry]) => {
      if (entry && entry.intersectionRatio >= 0.5)
        row.job.visible.add(row.skill.name);
      else row.job.visible.delete(row.skill.name);
    },
    { threshold: 0.5 }
  );
  observer.observe(element.value!);
});
onUnmounted(() => {
  observer?.disconnect();
  row.job.visible.delete(row.skill.name);
});
const stage = computed(() => row.job.stage);
const statusId = useId();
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
const state = computed(() => {
  const progress = stage.value;
  if (progress.kind !== "downloading") return progress.kind;
  if (row.index < progress.skillIndex) return "downloaded";
  if (row.index > progress.skillIndex) return "queued";
  return "downloading";
});
const files = computed(() =>
  stage.value.kind === "downloading"
    ? Math.max(
        0,
        Math.min(
          row.skill.files.length,
          stage.value.downloadedFiles - row.offset
        )
      )
    : 0
);
</script>
<template>
  <li
    ref="element"
    class="skill-row managed-skill-row pending-skill"
    :aria-label="
      (state === 'failed' ? 'Failed to install ' : 'Installing ') +
      row.skill.name
    "
    :aria-describedby="statusId"
    :data-state="state"
    :data-skill="row.skill.name"
  >
    <div class="skill-header">
      <span class="skill-disclosure">
        <OutlineIcon v-if="state === 'queued'" name="clock" />
        <OutlineIcon v-else-if="state === 'downloaded'" name="success" />
        <OutlineIcon v-else-if="state === 'failed'" name="error" />
        <OutlineIcon v-else name="refresh" class="spinning" />
      </span>
      <span class="skill-name">{{ row.skill.name }}</span>
      <span :id="statusId" class="skill-coverage">
        <template v-if="state === 'downloading'">
          <progress
            :aria-label="'Files downloaded for ' + row.skill.name"
            :value="files"
            :max="row.skill.files.length"
          />
          <span>Downloading</span>
          <b>{{ Math.floor((files * 100) / row.skill.files.length) }}%</b>
        </template>
        <template v-else-if="state === 'queued'">Queued</template>
        <template v-else-if="state === 'downloaded'">Downloaded</template>
        <template v-else-if="state === 'placing'">{{
          savingLabel(row.job.batch)
        }}</template>
        <template v-else-if="state === 'refreshing'"
          >Updating Library…</template
        >
        <template v-else-if="state === 'failed'"
          >Failed
          <button
            type="button"
            class="secondary-button"
            :aria-label="'Review ' + row.skill.name"
            :aria-disabled="busy || undefined"
            @click="!busy && $emit('review', row.job)"
          >
            Review
          </button></template
        >
        <template v-else>Preparing…</template>
      </span>
    </div>
    <p
      v-if="stage.kind === 'failed' && first"
      :role="announceFailure ? 'alert' : undefined"
      class="error-message"
    >
      {{ stage.message }}
      <button
        type="button"
        class="secondary-button"
        :aria-label="
          'Dismiss failed install of ' +
          row.job.batch.skills.map((skill) => skill.name).join(', ')
        "
        :aria-disabled="busy || undefined"
        @click="!busy && $emit('dismiss', row.job)"
      >
        Dismiss
      </button>
    </p>
  </li>
</template>
