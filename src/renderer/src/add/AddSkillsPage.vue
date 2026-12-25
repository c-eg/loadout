<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from "vue";
import { useAnnouncement } from "../announcements";
import { countLabel } from "../count-label";
import { handOffLostFocus } from "../focus-handoff";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useLibrary } from "../library/library-store";
import type { InstallBatch, InstallJob } from "../library/skill-installs";
import { focusScreenHeading } from "../screen-heading";
import AddFooter from "./AddFooter.vue";
import { useExistingFolders } from "./existing-folders";
import { useInstallPlan } from "./install-plan";
import NewSkillsCard from "./NewSkillsCard.vue";
import RepositoryForm from "./RepositoryForm.vue";
import { useSkillChoices } from "./skill-choices";
import { useSourceLookup } from "./source-lookup";
import { useToolChoices } from "./tool-choices";
import TurnOnCard from "./TurnOnCard.vue";

const { visible, from, repository, review } = defineProps<{
  visible: boolean;
  // Where Back leads.
  from: string;
  // Looked up straight away, such as after first-launch setup.
  repository?: string;
  // A failed install the user wants to change or try again.
  review?: InstallJob;
}>();
const emit = defineEmits<{
  install: [batch: InstallBatch, review?: InstallJob];
  leave: [];
  showSettings: [];
}>();

const { targets, enabledTargets } = useLibrary();
const announceSelection = useAnnouncement();
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const form = useTemplateRef("form");
const footer = useTemplateRef("footer");
const problemNote = useTemplateRef("problemNote");

const problem = ref(
  review?.stage.kind === "failed" ? review.stage.message : ""
);
const adding = ref(false);

const draft = review?.batch.draft;
const source = useSourceLookup({
  repository: draft?.repository ?? repository ?? "",
  found: draft?.preview,
  startOver() {
    problem.value = "";
    skillChoices.clear();
    toolChoices.clear();
  },
  countNew: () => fresh.value.length,
});
const { preview, elsewhere } = source;
const skillChoices = useSkillChoices(preview, review);
const { fresh, chosen, picked } = skillChoices;
const toolChoices = useToolChoices(review);
const folders = useExistingFolders(
  computed(() => fresh.value.map(({ name }) => name)),
  enabledTargets,
  ({ skillName, target }) =>
    chosen.value.has(skillName) &&
    toolChoices.ticked.value.some(({ id }) => id === target.id)
);
const plan = useInstallPlan(skillChoices, toolChoices, folders);
const { receiving, blocked, summary, label } = plan;

// Another choice answers what was wrong with the last ones. It does so at once, so
// it never clears what Add finds wrong with this one.
watch(
  [chosen, toolChoices.ticks],
  () => {
    problem.value = "";
  },
  { deep: true, flush: "sync" }
);
watch(
  () => (visible && preview.value ? picked.value.length : undefined),
  (count, previous) => {
    if (previous !== undefined && count !== undefined)
      announceSelection(`${countLabel(count, "Skill")} selected.`);
  }
);
// Files can change while the user is in another app.
watch(targets, () => {
  if (preview.value && !adding.value) void folders.lookAgain();
});

function focusHeading() {
  if (source.lookup.value.kind === "found") focusScreenHeading(heading.value);
  else form.value?.focus();
}
defineExpose({ focusHeading });
onMounted(async () => {
  if (repository && !review) void source.find();
  // After setup, what this page is in shows up later than the page itself.
  await nextTick();
  if (review) focusScreenHeading(heading.value);
  else form.value?.focus();
});
// A refresh can take away the folder, Skill or AI tool the user is on.
watch([folders.relevant, folders.look, fresh, enabledTargets], () =>
  handOffLostFocus(root.value, () => {
    const mainAction = footer.value?.mainAction;
    if (mainAction && !mainAction.disabled) mainAction.focus();
    else focusScreenHeading(heading.value);
  })
);

async function add(event: MouseEvent) {
  const current = preview.value;
  const confirmed = plan.batch.value;
  // The button moves as the page changes. Never take a second click as consent.
  if (!current || !confirmed || adding.value || event.detail > 1) return;
  problem.value = "";
  adding.value = true;
  try {
    const sameFolders = await folders.lookAgain();
    const samePlan =
      preview.value === current &&
      JSON.stringify(plan.batch.value?.requests) ===
        JSON.stringify(confirmed.requests);
    if (!sameFolders || !samePlan) {
      if (folders.look.value.kind !== "failed")
        problem.value = sameFolders
          ? "Your choices changed before Loadout added anything. Check them and try again."
          : "The folders in your AI tools changed. Check your answers and try again.";
      await nextTick();
      problemNote.value?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    emit(
      "install",
      {
        ...confirmed,
        draft: {
          repository: source.searched.value,
          preview: current,
          chosen: new Map(
            confirmed.skills.map(({ name, source: { path } }) => [name, path])
          ),
        },
      },
      review
    );
  } finally {
    adding.value = false;
  }
}
</script>

<template>
  <div ref="root" class="add-page">
    <div class="page">
      <header>
        <button
          type="button"
          class="secondary-button small-button back"
          @click="emit('leave')"
        >
          <OutlineIcon name="chevron-right" />{{ from }}
        </button>
        <h1 ref="heading">Add Skills</h1>
      </header>
      <RepositoryForm
        ref="form"
        :source="source"
        :visible="visible"
        :secondary="fresh.length > 0"
      />
      <p v-if="problem" ref="problemNote" role="alert" class="error-message">
        {{ problem }}
      </p>
      <div v-if="preview" class="add-columns">
        <NewSkillsCard
          :preview="preview"
          :elsewhere="elsewhere"
          :choices="skillChoices"
          :folders="folders"
        />
        <TurnOnCard
          v-if="fresh.length"
          :choices="toolChoices"
          :receiving="receiving"
          @show-settings="emit('showSettings')"
        />
      </div>
    </div>
    <AddFooter
      v-if="preview && fresh.length"
      ref="footer"
      :summary="summary"
      :label="label"
      :blocked="blocked"
      :adding="adding"
      :folders="folders"
      @add="add"
    />
  </div>
</template>
