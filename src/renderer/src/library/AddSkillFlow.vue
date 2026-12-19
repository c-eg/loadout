<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
} from "vue";
import type {
  BuiltInTargetId,
  InstallSkillRequest,
  LibrarySkill,
  SkillPreview,
  SourcePreview,
  Target,
  UnmanagedCollision,
} from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import { useAnnouncement } from "../announcements";
import { useDialogFocusRestoration } from "../dialogs/restore-dialog-focus";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useBackgroundRefresh } from "../background-refresh";
import { handOffLostFocus } from "../focus-handoff";
import { useLoadoutBridge } from "../loadout-bridge";
import { focusScreenHeading } from "../screen-heading";
import SkillPicker from "./SkillPicker.vue";
import SkillPreviewDetails from "./SkillPreviewDetails.vue";
import { isNewToLibrary } from "./skill-source";
import UnmanagedCollisionDialog from "./UnmanagedCollisionDialog.vue";

interface Installation {
  skills: SkillPreview[];
  targetIds: BuiltInTargetId[];
}

interface CollisionChoice extends UnmanagedCollision {
  overwrite: boolean;
}

class TargetReadError extends Error {}

type AddSkillState =
  | {
      step: "entering-source";
      problem?: { kind: "source" | "targets"; message: string };
    }
  | { step: "fetching" }
  | {
      step: "previewing";
      preview: SourcePreview;
      enabledTargets: Target[];
      problem?: string;
    }
  | {
      step: "choosing";
      preview: SourcePreview;
      enabledTargets: Target[];
      installation: Installation;
      collisions: [UnmanagedCollision, ...UnmanagedCollision[]];
      choices: CollisionChoice[];
    }
  | { step: "installing"; preview: SourcePreview; enabledTargets: Target[] };

const { visible } = defineProps<{ visible: boolean }>();
const emit = defineEmits<{
  added: [skills: LibrarySkill[]];
  cancel: [];
  showTargets: [];
}>();

const bridge = useLoadoutBridge();
const announcePreview = useAnnouncement();
const announceSelection = useAnnouncement();
const fetching = "Looking for Skills…";
const sourceInput = ref("");
const selectedTargetIds = ref<BuiltInTargetId[]>([]);
// A missing name is undecided, null is an explicit Skip, and "" is the root.
const folderChoices = shallowRef(new Map<string, string | null>());
const state = shallowRef<AddSkillState>({ step: "entering-source" });
const sourceInputId = useId();
const problemId = useId();
const libraryOnlyId = useId();
const summaryId = useId();
const repositoryInput = useTemplateRef("repositoryInput");
const heading = useTemplateRef("heading");
const findButton = useTemplateRef("findButton");
const targetChoice = useTemplateRef("targetChoice");
const installButton = useTemplateRef("installButton");
const flow = useTemplateRef("flow");
onMounted(() => repositoryInput.value?.focus());
const conjunction = new Intl.ListFormat("en", { type: "conjunction" });

function onlySkillIn(preview: SourcePreview): SkillPreview | undefined {
  const [skill, ...otherSkills] = preview.skills;
  return otherSkills.length === 0 && preview.rejectedFolders.length === 0
    ? skill
    : undefined;
}

const shownPreview = computed(() =>
  "preview" in state.value ? state.value.preview : undefined
);
const onlySkill = computed(
  () => shownPreview.value && onlySkillIn(shownPreview.value)
);
const installableSkills = computed(
  () => shownPreview.value?.skills.filter(isNewToLibrary) ?? []
);
const chosenSkills = computed(() =>
  installableSkills.value.filter(
    (skill) => folderChoices.value.get(skill.name) === skill.source.path
  )
);
const busy = computed(
  () =>
    state.value.step === "fetching" ||
    state.value.step === "choosing" ||
    state.value.step === "installing"
);
useDialogFocusRestoration(() => {
  const { step } = state.value;
  if (step === "installing") return "working";
  return step === "choosing" ? "choosing" : "idle";
});
const problem = computed(() => {
  if (state.value.step === "entering-source")
    return state.value.problem?.message;
  if (state.value.step === "previewing") return state.value.problem;
  return undefined;
});
const fetchFailed = computed(
  () =>
    state.value.step === "entering-source" &&
    state.value.problem?.kind === "source"
);
const installLabel = computed(() => {
  if (selectedTargetIds.value.length === 0) {
    return "Add to Library";
  }
  const count = chosenSkills.value.length;
  return count > 1 ? `Install ${count} Skills` : "Install Skill";
});
const selectionSummary = computed(() => {
  const skills = chosenSkills.value.length;
  const targets = selectedTargetIds.value.length;
  return `${skills} ${skills === 1 ? "Skill" : "Skills"} selected · ${targets} ${targets === 1 ? "Target" : "Targets"}`;
});
watch(
  () => (visible && shownPreview.value ? selectionSummary.value : undefined),
  (summary, previous) => {
    // The initial preview already announces the results of the lookup.
    announceSelection(previous ? summary : undefined);
  }
);

async function findSkill() {
  if (busy.value || sourceInput.value.trim() === "") {
    return;
  }
  const trigger = document.activeElement;
  state.value = { step: "fetching" };
  announcePreview(fetching);
  // These Targets start ticked. Any changed while the Skill is being found
  // are caught up with once the preview shows.
  targetRefresh.clearPending();
  retryTargetsOnReturn = false;
  try {
    const [preview, targets] = await Promise.all([
      bridge.previewSource(sourceInput.value),
      bridge.listTargets().catch((error: unknown) => {
        throw new TargetReadError(messageOf(error));
      }),
    ]);
    const enabledTargets = targets.filter((target) => target.enabled);
    const skill = onlySkillIn(preview);
    selectedTargetIds.value = enabledTargets.map((target) => target.id);
    folderChoices.value = new Map(
      skill && isNewToLibrary(skill) ? [[skill.name, skill.source.path]] : []
    );
    state.value = { step: "previewing", preview, enabledTargets };
    const count = new Set(preview.skills.map(({ name }) => name)).size;
    const folders = preview.skills.length;
    const rejected = preview.rejectedFolders.length;
    const libraryOnly =
      !enabledTargets.length && installableSkills.value.length > 0;
    announcePreview(
      `Found ${count} ${count === 1 ? "Skill" : "Skills"}` +
        (folders > count ? ` in ${folders} folders.` : ".") +
        (rejected
          ? ` ${rejected} ${rejected === 1 ? "folder" : "folders"} rejected.`
          : "") +
        (libraryOnly ? " Library only." : "")
    );
    await nextTick();
    if (
      visible &&
      (trigger === repositoryInput.value || trigger === findButton.value) &&
      document.activeElement === trigger
    ) {
      focusScreenHeading(
        flow.value?.querySelector<HTMLElement>("h2, legend, h3") ?? null
      );
    }
  } catch (error) {
    announcePreview();
    state.value = {
      step: "entering-source",
      problem:
        error instanceof TargetReadError
          ? {
              kind: "targets",
              message: `Loadout couldn't load Targets: ${error.message}`,
            }
          : {
              kind: "source",
              message: `Loadout couldn't fetch that Skill: ${messageOf(error)}`,
            },
    };
  }
}

function selectTarget(id: BuiltInTargetId, event: Event) {
  const checkbox = event.target as HTMLInputElement;
  if (busy.value) {
    checkbox.checked = selectedTargetIds.value.includes(id);
    return;
  }
  selectedTargetIds.value = checkbox.checked
    ? [...selectedTargetIds.value, id]
    : selectedTargetIds.value.filter((selected) => selected !== id);
}

// The Target change can succeed while the preview's read fails or is still
// in flight. Queue a retry on return without re-running the Source lookup.
let retryTargetsOnReturn = false;
watch(
  () => visible,
  (shown) => {
    if (shown && retryTargetsOnReturn) targetRefresh.request();
  }
);

// Only drop disabled Targets. A new Target is offered unticked, and a
// selection made while the read was in flight still counts.
const targetRefresh = useBackgroundRefresh(
  () => (state.value.step === "previewing" ? state.value : undefined),
  () => {
    retryTargetsOnReturn = true;
    return bridge.listTargets();
  },
  (shown, targets) => {
    retryTargetsOnReturn = false;
    const enabledTargets = targets.filter((target) => target.enabled);
    selectedTargetIds.value = selectedTargetIds.value.filter((id) =>
      enabledTargets.some((target) => target.id === id)
    );
    state.value = { ...shown, enabledTargets };
    void handOffLostFocus(flow.value, () => {
      if (!visible) return;
      if (targetChoice.value)
        targetChoice.value.querySelector("input")?.focus();
      else if (installButton.value && !installButton.value.disabled)
        installButton.value.focus();
      else findButton.value?.focus();
    });
  }
);
function focusHeading() {
  if (state.value.step !== "choosing") focusScreenHeading(heading.value);
}
defineExpose({ refreshTargets: targetRefresh.request, focusHeading });

function showInstallProblem(
  preview: SourcePreview,
  enabledTargets: Target[],
  { skills }: Installation,
  error: unknown
) {
  const names = conjunction.format(skills.map((skill) => skill.name));
  state.value = {
    step: "previewing",
    preview,
    enabledTargets,
    problem: `Loadout couldn't install ${names}: ${messageOf(error)}`,
  };
}

function requestsFor(
  { skills, targetIds }: Installation,
  choices: CollisionChoice[]
): InstallSkillRequest[] {
  return skills.map(({ name, source }) => {
    const choicesForSkill = choices.filter(
      (choice) => choice.skillName === name
    );
    const skippedTargetIds = choicesForSkill
      .filter((choice) => !choice.overwrite)
      .map((choice) => choice.target.id);
    return {
      source,
      targetIds: targetIds.filter(
        (targetId) => !skippedTargetIds.includes(targetId)
      ),
      overwriteUnmanagedSkillIn: choicesForSkill
        .filter((choice) => choice.overwrite)
        .map((choice) => choice.target.id),
    };
  });
}

async function installChosen(
  preview: SourcePreview,
  enabledTargets: Target[],
  installation: Installation,
  choices: CollisionChoice[]
) {
  state.value = { step: "installing", preview, enabledTargets };
  try {
    const installed = await bridge.installSkills(
      requestsFor(installation, choices)
    );
    emit("added", installed);
  } catch (error) {
    showInstallProblem(preview, enabledTargets, installation, error);
  }
}

async function install() {
  if (state.value.step !== "previewing" || chosenSkills.value.length === 0) {
    return;
  }
  const { preview, enabledTargets } = state.value;
  const installation: Installation = {
    skills: chosenSkills.value,
    targetIds: [...selectedTargetIds.value],
  };
  state.value = { step: "installing", preview, enabledTargets };
  let collisions: UnmanagedCollision[];
  try {
    collisions = await bridge.findUnmanagedCollisions(
      installation.skills.map((skill) => skill.name),
      installation.targetIds
    );
  } catch (error) {
    showInstallProblem(preview, enabledTargets, installation, error);
    return;
  }
  const [firstCollision, ...otherCollisions] = collisions;
  if (firstCollision) {
    state.value = {
      step: "choosing",
      preview,
      enabledTargets,
      installation,
      collisions: [firstCollision, ...otherCollisions],
      choices: [],
    };
    return;
  }
  await installChosen(preview, enabledTargets, installation, []);
}

function cancelInstallation() {
  if (state.value.step !== "choosing") return;
  const { preview, enabledTargets } = state.value;
  state.value = { step: "previewing", preview, enabledTargets };
}

async function resolveCollision(overwrite: boolean) {
  if (state.value.step !== "choosing") {
    return;
  }
  const { preview, enabledTargets, installation, collisions, choices } =
    state.value;
  const [current, next, ...rest] = collisions;
  const updatedChoices = [...choices, { ...current, overwrite }];
  if (next) {
    state.value = {
      ...state.value,
      collisions: [next, ...rest],
      choices: updatedChoices,
    };
    return;
  }
  await installChosen(preview, enabledTargets, installation, updatedChoices);
}
</script>

<template>
  <div ref="flow" class="add-skill">
    <header class="screen-header">
      <div>
        <h1 ref="heading">Add Skill</h1>
        <p class="screen-intro">
          Paste a GitHub repository link or a folder on its default branch. For
          private repositories, sign in with GitHub in Settings.
        </p>
      </div>
      <button
        type="button"
        class="secondary-button"
        :aria-disabled="busy || undefined"
        @click="!busy && emit('cancel')"
      >
        Cancel
      </button>
    </header>
    <form class="source-form" @submit.prevent="findSkill">
      <label :for="sourceInputId" class="field-label">GitHub repository</label>
      <div class="source-field">
        <input
          :id="sourceInputId"
          ref="repositoryInput"
          v-model="sourceInput"
          :aria-invalid="fetchFailed || undefined"
          :aria-describedby="fetchFailed ? problemId : undefined"
          class="text-input"
          type="text"
          placeholder="https://github.com/owner/repo or owner/repo"
          autocomplete="off"
          spellcheck="false"
          :readonly="busy"
          :aria-disabled="busy || undefined"
        />
        <button
          ref="findButton"
          type="submit"
          class="secondary-button"
          :disabled="sourceInput.trim() === ''"
          :aria-disabled="busy || undefined"
        >
          <OutlineIcon name="search" />
          Find Skill
        </button>
      </div>
    </form>
    <p v-if="problem" :id="problemId" role="alert" class="error-message">
      {{ problem }}
    </p>
    <p v-if="state.step === 'fetching'" class="progress-message">
      {{ fetching }}
    </p>
    <template v-if="'preview' in state">
      <SkillPreviewDetails v-if="onlySkill" :preview="onlySkill" />
      <SkillPicker
        v-else
        v-model="folderChoices"
        :preview="state.preview"
        :disabled="busy"
      />
      <template v-if="installableSkills.length > 0">
        <fieldset
          v-if="state.enabledTargets.length > 0"
          ref="targetChoice"
          class="target-choice"
          :aria-disabled="busy || undefined"
        >
          <legend>Install into</legend>
          <label
            v-for="target in state.enabledTargets"
            :key="target.id"
            class="target-option"
          >
            <input
              type="checkbox"
              :checked="selectedTargetIds.includes(target.id)"
              :aria-disabled="busy || undefined"
              @change="selectTarget(target.id, $event)"
            />
            {{ target.name }}
          </label>
        </fieldset>
        <div v-else class="skill-destination no-targets-note">
          <div>
            <h2>Library only</h2>
            <p :id="libraryOnlyId">
              No Targets are enabled.
              {{ onlySkill ? "This Skill" : "These Skills" }} won’t be installed
              in an AI tool yet.
            </p>
          </div>
          <button
            type="button"
            class="secondary-button"
            :aria-describedby="libraryOnlyId"
            :aria-disabled="busy || undefined"
            @click="!busy && emit('showTargets')"
          >
            Choose Targets
          </button>
        </div>
        <div class="form-actions">
          <span :id="summaryId">{{ selectionSummary }}</span>
          <button
            type="button"
            class="primary-button"
            ref="installButton"
            :aria-describedby="
              state.enabledTargets.length
                ? summaryId
                : `${summaryId} ${libraryOnlyId}`
            "
            :disabled="chosenSkills.length === 0"
            :aria-disabled="busy || undefined"
            @click="install"
          >
            {{ state.step === "installing" ? "Installing…" : installLabel }}
          </button>
        </div>
      </template>
    </template>
    <UnmanagedCollisionDialog
      v-if="visible && state.step === 'choosing'"
      :key="`${state.collisions[0].skillName}:${state.collisions[0].target.id}`"
      :skill-name="state.collisions[0].skillName"
      :target-name="state.collisions[0].target.name"
      installing
      @cancel="cancelInstallation"
      @skip="resolveCollision(false)"
      @overwrite="resolveCollision(true)"
    />
  </div>
</template>
