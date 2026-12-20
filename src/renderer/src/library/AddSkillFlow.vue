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
  MissingPublicRepository,
  SkillPreview,
  SourcePreview,
  Target,
} from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import { useAnnouncement } from "../announcements";
import FolderReview from "./FolderReview.vue";
import TargetIcon from "../icons/TargetIcon.vue";
import SharedFolderNotes from "./SharedFolderNotes.vue";
import OutlineIcon from "../icons/OutlineIcon.vue";
import { useBackgroundRefresh } from "../background-refresh";
import { handOffLostFocus } from "../focus-handoff";
import { useLoadoutBridge, type GitHubAccess } from "../loadout-bridge";
import { focusScreenHeading } from "../screen-heading";
import {
  installFailure,
  type InstallBatch,
  type InstallJob,
} from "./skill-installs";
import SkillPicker from "./SkillPicker.vue";
import SkillPreviewDetails from "./SkillPreviewDetails.vue";
import { isNewToLibrary, isSkillSelected } from "./skill-source";
import { useInstallPlan, impact } from "./install-plan";

type LookupProblem =
  MissingPublicRepository | { kind: "source" | "targets"; message: string };

class LookupError extends Error {
  constructor(readonly problem: LookupProblem) {
    super();
  }
}

type AddSkillState =
  | { step: "entering-source"; problem?: LookupProblem }
  | { step: "fetching" }
  | {
      step: "previewing" | "reviewing";
      preview: SourcePreview;
      enabledTargets: Target[];
    }
  | {
      step: "installing";
      preview: SourcePreview;
      enabledTargets: Target[];
    };

const { visible, gitHubAccess, review, reserved } = defineProps<{
  visible: boolean;
  gitHubAccess?: GitHubAccess;
  review?: InstallJob;
  reserved: ReadonlyMap<string, InstallJob | null>;
}>();
const emit = defineEmits<{
  install: [batch: InstallBatch];
  cancel: [];
  showTargets: [];
  signIn: [];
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
// Dismissing an install message must not invalidate a Target refresh in
// flight for the same preview, particularly while restoring a failed batch.
const installError = ref<string>();
const sourceInputId = useId();
const problemId = useId();
const destinationId = useId();
const libraryOnlyId = useId();
const sharedNotePrefix = useId();
const summaryId = useId();
const warningId = useId();
const checkErrorId = useId();
const repositoryInput = useTemplateRef("repositoryInput");
const heading = useTemplateRef("heading");
const findButton = useTemplateRef("findButton");

const targetChoice = useTemplateRef("targetChoice");
const installProblem = useTemplateRef("installProblem");
const installFooter = useTemplateRef("installFooter");
const installButton = useTemplateRef("installButton");
const retryButton = useTemplateRef("retryButton");
const replacement = useTemplateRef("replacement");
const flow = useTemplateRef("flow");
if (review) {
  const { batch, stage } = review;
  sourceInput.value = batch.sourceInput;
  selectedTargetIds.value = batch.targetIds;
  folderChoices.value = batch.folderChoices;
  state.value = {
    step: "previewing",
    preview: batch.preview,
    enabledTargets: batch.enabledTargets,
  };
  if (stage.kind === "failed") installError.value = stage.message;
}
onMounted(() => {
  if (review) {
    installButton.value?.focus();
    targetRefresh.request();
  } else repositoryInput.value?.focus();
});

function onlySkillIn(preview: SourcePreview): SkillPreview | undefined {
  const [skill, ...otherSkills] = preview.skills;
  return otherSkills.length === 0 && preview.rejectedFolders.length === 0
    ? skill
    : undefined;
}

const newlyInstalled = shallowRef(new Set<string>());
function reservation(name: string, preview: SourcePreview) {
  if (newlyInstalled.value.has(name)) return "Already in your Library.";
  const job = reserved.get(name);
  if (job && job === review && job.batch.preview === preview) return;
  if (job === null) return "Already in your Library.";
  if (job?.stage.kind === "failed")
    return "Review or dismiss the failed install in your Library first.";
  if (job)
    return "Already queued or installing. Check your Library for progress.";
}
// Keep the original pinned preview for installation. The picker also needs to
// reflect reservations from other batches, including Select all and single Skills.
const shownPreview = computed<SourcePreview | undefined>(() => {
  if (!("preview" in state.value)) return undefined;
  const { preview } = state.value;
  return {
    ...preview,
    skills: preview.skills.map((skill) => {
      const explanation =
        isNewToLibrary(skill) && reservation(skill.name, preview);
      return explanation
        ? {
            ...skill,
            libraryStatus: { kind: "name-conflict" as const, explanation },
          }
        : skill;
    }),
  };
});
const distinctSkillCount = computed(
  () => new Set(shownPreview.value?.skills.map((skill) => skill.name)).size
);
const onlySkill = computed(
  () => shownPreview.value && onlySkillIn(shownPreview.value)
);
const installableSkills = computed(
  () => shownPreview.value?.skills.filter(isNewToLibrary) ?? []
);
const chosenSkills = computed(() =>
  installableSkills.value.filter((skill) =>
    isSkillSelected(skill, folderChoices.value)
  )
);

const {
  folders,
  approved,
  requests,
  checking,
  loading,
  checkError,
  refreshFolders,
  planUnchanged,
  withoutPlacement,
  replaceCount,
} = useInstallPlan(installableSkills, chosenSkills, selectedTargetIds);
const busy = computed(
  () => state.value.step === "fetching" || state.value.step === "installing"
);
const problem = computed(() =>
  state.value.step === "entering-source" ? state.value.problem : undefined
);
const fetchFailed = computed(
  () =>
    problem.value?.kind === "source" ||
    problem.value?.kind === "missing-public-repository"
);
const signInUnavailable = computed(
  () =>
    gitHubAccess === "unavailable" ||
    (problem.value?.kind === "missing-public-repository" &&
      !problem.value.signInAvailable)
);

function clearSourceProblem() {
  if (fetchFailed.value) state.value = { step: "entering-source" };
}

function clearInstallProblem() {
  installError.value = undefined;
}

// Approval can arrive after the user has already returned to Add Skill.
watch(
  () => gitHubAccess,
  (access) => {
    if (problem.value?.kind !== "missing-public-repository") return;
    if (access === "signed-in") clearSourceProblem();
    void handOffLostFocus(flow.value, () => {
      if (visible) repositoryInput.value?.focus();
    });
  }
);

function countLabel(count: number, noun: string) {
  return count + " " + noun + (count === 1 ? "" : "s");
}

const installLabel = computed(() => {
  if (!chosenSkills.value.length) return "Install";
  if (loading.value) return "Checking folders…";
  if (replaceCount.value)
    return `Install and replace ${countLabel(replaceCount.value, "skill")}`;
  if (withoutPlacement.value.size === chosenSkills.value.length)
    return "Add to Library";
  return `Install ${skillCount.value}`;
});
const skillCount = computed(() =>
  countLabel(chosenSkills.value.length, "Skill")
);
const selectionSummary = computed(() => {
  const targets = selectedTargetIds.value.length;
  return `${skillCount.value} selected · ${countLabel(targets, "AI tool")}`;
});

const reviewing = computed(() => state.value.step === "reviewing");
function openReview() {
  if (state.value.step === "previewing" && !checking.value)
    state.value = { ...state.value, step: "reviewing" };
}
function closeReview(draft?: Set<string>) {
  if (state.value.step !== "reviewing") return;
  state.value = { ...state.value, step: "previewing" };
  if (draft) {
    approved.value = draft;
    clearInstallProblem();
  }
}
watch([folders, checkError], () => {
  closeReview();
  if (checkError.value) clearInstallProblem();
  const replacing = document.activeElement === replacement.value;
  void handOffLostFocus(flow.value, () => {
    if (!visible) return;
    if (replacing && replacement.value)
      replacement.value.focus({ preventScroll: true });
    else (retryButton.value ?? installButton.value)?.focus();
  });
});
// A click can span a refresh. A different set of folders needs a fresh
// label and checkbox so releasing the old press cannot approve the new set.
const replacementKey = computed(() =>
  JSON.stringify(folders.value.map((folder) => folder.key))
);
const replacementLabel = computed(() => {
  const [first] = folders.value;
  if (first && folders.value.length === 1)
    return "Replace " + first.skillName + " in " + first.target.name;
  const count = approved.value.size;
  return count
    ? `Replace ${count} of ${folders.value.length} existing folders`
    : `Replace all ${folders.value.length} existing folders`;
});
function toggleReplacement() {
  if (busy.value || checking.value) return;
  clearInstallProblem();
  approved.value = approved.value.size
    ? new Set()
    : new Set(folders.value.map((f) => f.key));
}
// The main summary already covers batches saved entirely to the Library.
const libraryOnlyNote = computed(() => {
  if (checkError.value || loading.value) return undefined;
  const count = withoutPlacement.value.size;
  if (!count || count === chosenSkills.value.length) return undefined;
  const subject =
    count === 1
      ? [...withoutPlacement.value][0]
      : `${count} of ${skillCount.value}`;
  return `${subject} will be saved in your Library only.`;
});
const warning = computed(() =>
  !loading.value && replaceCount.value ? impact(approved.value.size) : undefined
);
const announceImpact = useAnnouncement();
// Ignore transient states while checking a changed selection.
const settledCount = computed<number>((previous) =>
  checking.value || checkError.value ? (previous ?? 0) : approved.value.size
);
watch([settledCount, reviewing], ([count], [previous, wasReviewing]) => {
  // The dialog has already announced the draft that Done applies.
  if (wasReviewing || count === previous) return;
  announceImpact(
    visible && folders.value.length && !reviewing.value
      ? impact(count)
      : undefined
  );
});

const installMessage = computed(() =>
  state.value.step === "installing" ? "Preparing installation…" : undefined
);
useAnnouncement(() => (visible ? installMessage.value : undefined));
watch(
  installMessage,
  (message) => {
    const button = installButton.value;
    if (!visible || !button || button !== document.activeElement) return;
    if (message) {
      // Scrolling an already pinned button moves the list behind it.
      if (
        installFooter.value &&
        getComputedStyle(installFooter.value).position !== "sticky"
      )
        button.scrollIntoView?.({ block: "nearest" });
    } else if (installProblem.value) {
      // A submission can start anywhere along a long list. Put the reason
      // it stopped and the updated choices together in the user's path.
      focusScreenHeading(installProblem.value);
    }
  },
  { flush: "post" }
);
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
  clearInstallProblem();
  newlyInstalled.value = new Set();
  state.value = { step: "fetching" };
  announcePreview(fetching);
  // These Targets start ticked. Any changed while the Skill is being found
  // are caught up with once the preview shows.
  targetRefresh.clearPending();
  restoringBatch = false;
  retryTargetsOnReturn = false;
  try {
    const [preview, targets] = await Promise.all([
      bridge.previewSource(sourceInput.value).then((result) => {
        // Fail as soon as either read fails, even if the other is still pending.
        if ("kind" in result) throw new LookupError(result);
        return result;
      }),
      bridge.listTargets().catch((error: unknown) => {
        throw new LookupError({
          kind: "targets",
          message: `Loadout couldn't load AI tools: ${messageOf(error)}`,
        });
      }),
    ]);
    const enabledTargets = targets.filter((target) => target.enabled);
    const skill = onlySkillIn(preview);
    selectedTargetIds.value = enabledTargets.map((target) => target.id);
    folderChoices.value = new Map(
      skill && isNewToLibrary(skill) ? [[skill.name, skill.source.path]] : []
    );
    state.value = { step: "previewing", preview, enabledTargets };
    const count = distinctSkillCount.value;
    const folderCount = preview.skills.length;
    const rejected = preview.rejectedFolders.length;
    const noTargets =
      !enabledTargets.length && installableSkills.value.length > 0;
    announcePreview(
      `Found ${countLabel(count, "Skill")}` +
        (folderCount > count ? ` in ${folderCount} folders.` : ".") +
        (rejected ? ` ${countLabel(rejected, "folder")} rejected.` : "") +
        (noTargets ? " Library only." : "")
    );
    await nextTick();
    if (
      visible &&
      (trigger === repositoryInput.value || trigger === findButton.value) &&
      document.activeElement === trigger
    ) {
      focusScreenHeading(
        flow.value?.querySelector<HTMLElement>("h2, h3") ?? null,
        { preventScroll: true }
      );
    }
  } catch (error) {
    announcePreview();
    const failure: LookupProblem =
      error instanceof LookupError
        ? error.problem
        : {
            kind: "source",
            message: `Loadout couldn't fetch that Skill: ${messageOf(error)}`,
          };
    state.value = { step: "entering-source", problem: failure };
    if (
      failure.kind !== "targets" &&
      visible &&
      trigger === findButton.value &&
      document.activeElement === trigger
    )
      repositoryInput.value?.focus();
  }
}

function setSelectedTargets(targets: Target[]) {
  if (busy.value) return;
  clearInstallProblem();
  selectedTargetIds.value = targets.map((target) => target.id);
}

function selectTarget(id: BuiltInTargetId, event: Event) {
  const checkbox = event.target as HTMLInputElement;
  if (busy.value) {
    checkbox.checked = selectedTargetIds.value.includes(id);
    return;
  }
  clearInstallProblem();
  selectedTargetIds.value = checkbox.checked
    ? [...selectedTargetIds.value, id]
    : selectedTargetIds.value.filter((selected) => selected !== id);
}

// The Target change can succeed while the preview's read fails or is still
// in flight. Queue a retry on return without re-running the Source lookup.
let retryTargetsOnReturn = false;
// Restoring a failed batch already starts a fresh check on mount.
let restoringBatch = !!review;
watch(
  () => visible,
  (shown) => {
    if (shown && retryTargetsOnReturn) targetRefresh.request();
  }
);

function refreshSelection(targets: Target[], selected: BuiltInTargetId[]) {
  const enabledTargets = targets.filter((target) => target.enabled);
  const remaining = selected.filter((id) =>
    enabledTargets.some((target) => target.id === id)
  );
  return { enabledTargets, remaining };
}

// Only drop disabled Targets. A new Target is offered unticked, and a
// selection made while the read was in flight still counts.
const targetRefresh = useBackgroundRefresh(
  () => (state.value.step === "previewing" ? state.value : undefined),
  () => {
    retryTargetsOnReturn = true;
    const rescan = !restoringBatch;
    restoringBatch = false;
    return bridge.listTargets().then((targets) => ({ targets, rescan }));
  },
  (shown, { targets, rescan }) => {
    retryTargetsOnReturn = false;
    const { enabledTargets, remaining } = refreshSelection(
      targets,
      selectedTargetIds.value
    );
    const dropped = remaining.length !== selectedTargetIds.value.length;
    if (dropped) selectedTargetIds.value = remaining;
    if (rescan || dropped) refreshFolders();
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
  if (state.value.step === "entering-source" && sourceInput.value.trim())
    return repositoryInput.value?.focus();
  focusScreenHeading(heading.value);
}
defineExpose({ refreshTargets: targetRefresh.request, focusHeading });

async function install() {
  if (
    state.value.step !== "previewing" ||
    !chosenSkills.value.length ||
    checking.value ||
    checkError.value
  )
    return;
  const { preview, enabledTargets } = state.value;
  const skills = chosenSkills.value;
  const targetIds = [...selectedTargetIds.value];
  clearInstallProblem();
  state.value = { step: "installing", preview, enabledTargets };
  try {
    const [targets, installed] = await Promise.all([
      bridge.listTargets(),
      bridge.listLibrarySkills(),
    ]);
    const { enabledTargets: enabled, remaining } = refreshSelection(
      targets,
      targetIds
    );
    newlyInstalled.value = new Set(installed.map((s) => s.name));
    void handOffLostFocus(flow.value, () => {
      if (visible && !retryButton.value)
        focusScreenHeading(
          flow.value?.querySelector<HTMLElement>("h2, h3") ?? heading.value
        );
    });
    const eligible = skills.filter(
      (skill) => !reservation(skill.name, preview)
    );
    if (eligible.length !== skills.length) {
      const choices = new Map(folderChoices.value);
      for (const skill of skills)
        if (!eligible.includes(skill)) choices.delete(skill.name);
      folderChoices.value = choices;
    }
    const changed =
      remaining.length !== targetIds.length ||
      eligible.length !== skills.length;
    if (
      changed ||
      !(await planUnchanged()) ||
      skills.some((skill) => reservation(skill.name, preview))
    ) {
      selectedTargetIds.value = remaining;
      if (changed) await refreshFolders();
      state.value = {
        step: "previewing",
        preview,
        enabledTargets: enabled,
      };
      if (!checkError.value)
        installError.value =
          "The installation has changed. Review the updated plan before installing.";
      return;
    }
    emit("install", {
      preview,
      enabledTargets,
      skills,
      requests: requests.value,
      sourceInput: sourceInput.value,
      folderChoices: folderChoices.value,
      targetIds,
    });
  } catch (error) {
    state.value = {
      step: "previewing",
      preview,
      enabledTargets,
    };
    installError.value = installFailure(skills, error);
  }
}
</script>

<template>
  <div ref="flow" class="add-skill">
    <header class="screen-header">
      <div>
        <h1 ref="heading">
          {{ distinctSkillCount > 1 ? "Add Skills" : "Add Skill" }}
        </h1>
        <p v-if="shownPreview" class="screen-intro">
          Save Skills to your Library and choose which AI tools should also get
          a copy.
        </p>
        <p v-else class="screen-intro">
          Paste a GitHub repository link or a folder on its default branch.
          <template v-if="gitHubAccess === 'signed-out' && !signInUnavailable">
            For private repositories, sign in with GitHub in Settings.
          </template>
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
          @input="clearSourceProblem"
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
    <div v-if="problem" :id="problemId" role="alert" class="error-message">
      <template v-if="problem.kind === 'missing-public-repository'">
        <strong
          >We couldn’t find a public repository at
          {{ problem.repository }}.</strong
        >
        Check the owner and repository name.
        <template v-if="signInUnavailable">
          GitHub sign-in is unavailable. You can still use public repositories.
        </template>
        <template v-else-if="gitHubAccess === 'signed-out'">
          For a private repository,
          <button type="button" @click="emit('signIn')">
            sign in through Settings
          </button>
          and try again.
        </template>
        <template v-else-if="gitHubAccess === 'signed-in'">
          Try again with your GitHub account.
        </template>
      </template>
      <template v-else>{{ problem.message }}</template>
    </div>
    <p v-if="state.step === 'fetching'" class="progress-message">
      {{ fetching }}
    </p>
    <template v-if="shownPreview && 'preview' in state">
      <SkillPreviewDetails v-if="onlySkill" :preview="onlySkill" />
      <SkillPicker
        v-else
        v-model="folderChoices"
        :preview="shownPreview"
        :selected-count="chosenSkills.length"
        :disabled="busy"
        @update:model-value="clearInstallProblem"
      />
      <div
        v-if="installError"
        ref="installProblem"
        :id="problemId"
        role="alert"
        class="error-message"
      >
        {{ installError }}
      </div>
      <div
        v-if="installableSkills.length > 0"
        class="install-panel"
        role="group"
        :aria-labelledby="destinationId"
        :aria-disabled="busy || undefined"
      >
        <div class="install-options">
          <template v-if="state.enabledTargets.length">
            <div class="target-choice-header">
              <strong :id="destinationId"
                ><OutlineIcon name="targets" />Install into</strong
              >
              <div class="target-actions">
                <button
                  type="button"
                  :aria-label="
                    selectedTargetIds.length
                      ? 'Clear all AI tools'
                      : 'Select all AI tools'
                  "
                  :aria-disabled="busy || undefined"
                  @click="
                    setSelectedTargets(
                      selectedTargetIds.length ? [] : state.enabledTargets
                    )
                  "
                >
                  {{ selectedTargetIds.length ? "Clear all" : "Select all" }}
                </button>
              </div>
            </div>
            <div ref="targetChoice" class="target-choice">
              <label
                v-for="target in state.enabledTargets"
                :key="target.id"
                class="target-option"
              >
                <input
                  type="checkbox"
                  :checked="selectedTargetIds.includes(target.id)"
                  :aria-disabled="busy || undefined"
                  :aria-describedby="
                    target.sharedSkillsNote
                      ? sharedNotePrefix + target.id
                      : undefined
                  "
                  @change="selectTarget(target.id, $event)"
                />
                <OutlineIcon
                  :name="
                    selectedTargetIds.includes(target.id) ? 'check' : 'add'
                  "
                />
                <TargetIcon :id="target.id" /> {{ target.name }}
              </label>
            </div>
            <SharedFolderNotes
              :targets="state.enabledTargets"
              :id-prefix="sharedNotePrefix"
            />
          </template>
          <div v-else class="skill-destination no-targets-note">
            <div>
              <h2 :id="destinationId">Library only</h2>
              <p :id="libraryOnlyId">
                Loadout isn’t managing Skills for any AI tools.
                {{ onlySkill ? "This Skill" : "These Skills" }} won’t be
                installed in an AI tool yet.
              </p>
            </div>
            <button
              type="button"
              class="secondary-button"
              :aria-describedby="libraryOnlyId"
              :aria-disabled="busy || undefined"
              @click="!busy && emit('showTargets')"
            >
              Choose AI Tools
            </button>
          </div>

          <div
            v-if="state.enabledTargets.length || checkError"
            class="folder-check"
          >
            <div v-if="checkError" :id="checkErrorId" role="alert">
              {{ checkError }}
            </div>
            <span v-else-if="loading">Checking for existing folders…</span>
            <template v-else-if="folders.length">
              <div>
                <label :key="replacementKey">
                  <input
                    ref="replacement"
                    type="checkbox"
                    :checked="approved.size > 0"
                    :indeterminate="
                      approved.size > 0 && approved.size < folders.length
                    "
                    :aria-disabled="busy || checking || undefined"
                    @click="(busy || checking) && $event.preventDefault()"
                    @change="toggleReplacement"
                  />
                  {{ replacementLabel }}
                </label>
                <p>
                  Unchecked folders keep their files. Library copies replace all
                  files in checked folders, including local additions.
                </p>
              </div>
              <div class="target-actions" v-if="folders.length > 1">
                <button
                  type="button"
                  :aria-disabled="busy || checking || undefined"
                  :aria-busy="checking || undefined"
                  @click="openReview"
                >
                  Review folders
                </button>
              </div>
            </template>
            <span v-else-if="chosenSkills.length && selectedTargetIds.length"
              >No matching folders found.</span
            >
            <span v-else-if="!selectedTargetIds.length"
              >No AI tools selected. Only your Library will change.</span
            >
            <span v-else
              >Existing folders will be kept unless you choose to replace
              them.</span
            >
            <span
              v-if="libraryOnlyNote"
              :id="libraryOnlyId"
              class="library-only-note"
            >
              <OutlineIcon name="library" />{{ libraryOnlyNote }}
            </span>
          </div>
        </div>
        <div ref="installFooter" class="install-footer">
          <div class="form-actions">
            <div
              v-if="state.step === 'installing'"
              :id="summaryId"
              class="install-progress"
            >
              <OutlineIcon name="refresh" class="spinning" />
              <span>{{ installMessage }}</span>
            </div>
            <div v-else-if="checkError" class="install-summary">
              Couldn’t check existing folders.
            </div>
            <div v-else-if="loading" :id="summaryId" class="install-summary">
              {{ selectionSummary }}
            </div>
            <div
              v-else-if="warning"
              class="install-summary replacement-warning"
            >
              <strong :id="summaryId">{{ selectionSummary }}</strong>
              <div :id="warningId">{{ warning }}</div>
            </div>
            <div v-else class="install-summary">
              <span :id="summaryId" hidden>{{ selectionSummary }}</span>
              <OutlineIcon name="library" />
              <span v-if="!chosenSkills.length"
                >Select a Skill above to continue</span
              >
              <span v-else>
                <strong>{{ skillCount }}</strong>
                {{
                  withoutPlacement.size !== chosenSkills.length
                    ? "will also be saved in your Library"
                    : "will be saved in your Library only"
                }}
              </span>
            </div>
            <button
              v-if="checkError"
              ref="retryButton"
              class="secondary-button"
              type="button"
              :aria-describedby="checkErrorId"
              @click="refreshFolders"
            >
              Retry
            </button>
            <button
              v-else
              type="button"
              :class="warning ? 'danger-button' : 'primary-button'"
              ref="installButton"
              :aria-describedby="
                [
                  summaryId,
                  installError && problemId,
                  (libraryOnlyNote || !state.enabledTargets.length) &&
                    libraryOnlyId,
                  warning && state.step !== 'installing' && warningId,
                ]
                  .filter(Boolean)
                  .join(' ')
              "
              :disabled="chosenSkills.length === 0"
              :aria-disabled="busy || checking || undefined"
              :aria-busy="checking || undefined"
              @click="install"
            >
              {{ state.step === "installing" ? "Installing…" : installLabel }}
            </button>
          </div>
        </div>
      </div>
    </template>
    <FolderReview
      v-if="visible && reviewing"
      :folders="folders"
      :approved="approved"
      @apply="closeReview"
      @cancel="closeReview()"
    />
  </div>
</template>
