<script setup lang="ts">
import { nextTick, onMounted, useTemplateRef, watch } from "vue";
import { useAnnouncement } from "../announcements";
import { countLabel } from "../count-label";
import { handOffLostFocus } from "../focus-handoff";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useLibrary } from "../library/library-store";
import type { InstallBatch, InstallJob } from "../library/skill-installs";
import { focusScreenHeading } from "../screen-heading";
import { useAddSession } from "./add-session";
import AddFooter from "./AddFooter.vue";
import NewSkillsCard from "./NewSkillsCard.vue";
import RepositoryForm from "./RepositoryForm.vue";
import TurnOnCard from "./TurnOnCard.vue";

const { visible, from, repository, review } = defineProps<{
  visible: boolean;
  // Where Back leads.
  from: string;
  repository?: string;
  review?: InstallJob;
}>();
const emit = defineEmits<{
  install: [batch: InstallBatch, review?: InstallJob];
  leave: [];
  showSettings: [];
}>();

const { enabledTargets } = useLibrary();
const announceSelection = useAnnouncement();
const root = useTemplateRef("root");
const heading = useTemplateRef("heading");
const form = useTemplateRef("form");
const footer = useTemplateRef("footer");
const problemNote = useTemplateRef("problemNote");

const session = useAddSession({ repository, review });
const { source, preview, folders, problem } = session;
const { fresh, picked } = session.skills;

watch(
  () => (visible && preview.value ? picked.value.length : undefined),
  (count, previous) => {
    if (previous !== undefined && count !== undefined) {
      announceSelection(`${countLabel(count, "Skill")} selected.`);
    }
  }
);

function focusHeading() {
  if (source.lookup.value.kind === "found") {
    focusScreenHeading(heading.value);
  } else {
    form.value?.focus();
  }
}

defineExpose({ focusHeading });
onMounted(async () => {
  // After setup, what this page is in shows up later than the page itself.
  await nextTick();

  if (review) {
    focusScreenHeading(heading.value);
  } else {
    form.value?.focus();
  }
});
// A refresh can take away the folder, Skill or AI tool the user is on.
watch([folders.relevant, folders.look, fresh, enabledTargets], () =>
  handOffLostFocus(root.value, () => {
    const mainAction = footer.value?.mainAction;

    if (mainAction && !mainAction.disabled) {
      mainAction.focus();
    } else {
      focusScreenHeading(heading.value);
    }
  })
);

async function add({ detail }: MouseEvent) {
  // The button moves as the page changes. Never take a second click as consent.
  if (detail > 1) {
    return;
  }

  const batch = await session.confirm();

  if (batch) {
    return emit("install", batch, review);
  }

  await nextTick();
  problemNote.value?.scrollIntoView?.({ block: "nearest" });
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
        <NewSkillsCard :preview="preview" :session="session" />
        <TurnOnCard
          v-if="fresh.length"
          :session="session"
          @show-settings="emit('showSettings')"
        />
      </div>
    </div>
    <AddFooter
      v-if="preview && fresh.length"
      ref="footer"
      :session="session"
      @add="add"
    />
  </div>
</template>
