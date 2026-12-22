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
import { choiceAllows, choiceCovers } from "../../../shared/skill-choice";
import { useAnnouncement } from "../announcements";
import FolderReview from "./FolderReview.vue";
import TargetIcon from "../icons/TargetIcon.vue";
import SharedFolderNotes from "./SharedFolderNotes.vue";
import { countLabel } from "../count-label";
import { useSharedFolderNoteId } from "../targets/shared-folder-note";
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
import { impact, isReplaceable, useInstallPlan } from "./install-plan";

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
      step: "previewing" | "reviewing" | "installing";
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
const libraryOnlyId = useId();
const noteId = useSharedFolderNoteId();
const summaryId = useId();
const detailId = useId();
const checkErrorId = useId();
const repositoryInput = useTemplateRef("repositoryInput");
const heading = useTemplateRef("heading");
const findButton = useTemplateRef("findButton");

const targetChoice = useTemplateRef("targetChoice");
const installProblem = useTemplateRef("installProblem");
const installFooter = useTemplateRef("installFooter");
const installButton = useTemplateRef("installButton");
const retryButton = useTemplateRef("retryButton");
const folderReview = useTemplateRef("folderReview");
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
const conjunction = new Intl.ListFormat("en", { type: "conjunction" });
// The user's own Skill Choices in AI Tools. Explain why these are selected.
const skillChoiceNote = computed(() => {
  if (!("preview" in state.value)) return "";
  const { preview, enabledTargets } = state.value;
  const names = enabledTargets
    .filter(
      ({ id, skillChoice }) =>
        selectedTargetIds.value.includes(id) &&
        choiceCovers(skillChoice, preview.repository)
    )
    .map(({ name }) => name);
  if (!names.length) return "";
  const [verb, one] = names.length === 1 ? ["gets", "it"] : ["get", "one"];
  return `${conjunction.format(names)} ${verb} new Skills from ${preview.repository}. Deselect ${one} to leave it out this time.`;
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
const hasInstallableSkills = computed(() => installableSkills.value.length > 0);
// Match the Library's order so the first Skill here is also the first row there.
const chosenSkills = computed(() =>
  installableSkills.value
    .filter((skill) => isSkillSelected(skill, folderChoices.value))
    .toSorted((a, b) => (a.name < b.name ? -1 : 1))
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

function cancel() {
  if (!busy.value) emit("cancel");
}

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

const reviewing = computed(
  () => state.value.step === "reviewing" || state.value.step === "installing"
);
const destinations = computed(() =>
  "enabledTargets" in state.value
    ? state.value.enabledTargets.filter((target) =>
        selectedTargetIds.value.includes(target.id)
      )
    : []
);
const skillCount = computed(() =>
  countLabel(chosenSkills.value.length, "Skill")
);
const toolCount = computed(() =>
  countLabel(selectedTargetIds.value.length, "AI tool")
);
const selectionSummary = computed(
  () => `${skillCount.value} selected · ${toolCount.value}`
);
// A background check can change the plan between pointer down and up.
// Replace the action in that case, even if its visible label didn't change.
const actionKey = computed(() =>
  reviewing.value
    ? JSON.stringify([
        selectedTargetIds.value,
        chosenSkills.value.map((skill) => skill.name),
        folders.value.map((folder) => folder.key),
      ])
    : "select"
);
const selectionDetail = computed(() => {
  if (!chosenSkills.value.length)
    return "Select at least one Skill to continue.";
  if (loading.value) return "Checking for existing folders…";
  if (!selectedTargetIds.value.length) return "Library only";
  return folders.value.length
    ? countLabel(folders.value.length, "existing folder") + " to review"
    : "No existing folders to review";
});
const stepCopy = computed(() => {
  if (!reviewing.value)
    return {
      title: "Choose Skills and AI tools",
      intro:
        "Every selected Skill goes into your Library. Choose which AI tools get a copy.",
    };
  if (checkError.value || loading.value)
    return { title: "Review installation" };
  const skills = folders.value.filter(isReplaceable);
  const [first] = skills;
  if (first) {
    const oneSkill = skills.every(
      ({ skillName }) => skillName === first.skillName
    );
    const oneTool = skills.every(({ target }) => target.id === first.target.id);
    const subject = oneTool
      ? `${first.target.name} already has`
      : "These AI tools already have";
    const context = oneSkill
      ? `${subject} a Skill with the same name.`
      : `${subject} Skills with the same names.`;
    const choices = oneSkill ? "copies" : "ones";
    return {
      title: oneSkill
        ? "Keep or overwrite this Skill?"
        : "Choose which Skills to overwrite",
      intro:
        skills.length === 1
          ? `${context} Check it if you want Loadout to replace and manage it. Otherwise, your copy stays untouched.`
          : `${context} Check the ${choices} you want Loadout to replace and manage. Unchecked copies stay untouched.`,
    };
  }
  if (folders.value.length) {
    const one = folders.value.length === 1;
    return {
      title: one
        ? "This copy can't be installed"
        : "These copies can't be installed",
      intro: `Loadout will skip ${one ? "it" : "them"}. Every selected Skill still goes into your Library.`,
    };
  }
  if (destinations.value.length)
    return {
      title: "Ready to install",
      intro:
        "No folders need replacing. Each selected AI tool will get a new copy.",
    };
  return {
    title: "Save to your Library",
    intro:
      "No AI tools selected. You can install copies later from your Library.",
  };
});
const actionLabel = computed(() => {
  if (state.value.step === "installing") return "Installing…";
  if (loading.value) return "Checking folders…";
  if (!reviewing.value)
    return folders.value.length ? "Review folders" : "Review installation";
  if (approved.value.size)
    return "Install and replace " + countLabel(approved.value.size, "folder");
  return requests.value.some((request) => request.targetIds.length)
    ? "Install " + skillCount.value
    : "Add to Library";
});

async function showStep() {
  await nextTick();
  if (!visible) return;
  const main = flow.value?.closest("main");
  if (main) main.scrollTop = 0;
  focusScreenHeading(heading.value, { preventScroll: true });
}

function back() {
  if (state.value.step !== "reviewing") return;
  state.value = { ...state.value, step: "previewing" };
  void showStep();
}

useAnnouncement(() =>
  visible &&
  state.value.step === "reviewing" &&
  folders.value.length &&
  !checkError.value &&
  !loading.value
    ? impact(approved.value.size)
    : undefined
);
function handOffPlanFocus() {
  const reviewFallback = folderReview.value?.captureFocusFallback();
  const fromFooter = installFooter.value?.contains(document.activeElement);
  void handOffLostFocus(flow.value, () => {
    if (!visible) return;
    if (retryButton.value) return retryButton.value.focus();
    // Keep Retry and the action interchangeable. If submission removes the
    // entire footer, proceed() focuses the reason the plan is unavailable.
    if (fromFooter) return installButton.value?.focus();
    if (reviewing.value) {
      const control = reviewFallback?.();
      if (control) control.focus();
      else focusHeading();
    } else if (targetChoice.value) {
      targetChoice.value.querySelector("input")?.focus();
    } else if (installButton.value && !installButton.value.disabled) {
      installButton.value.focus();
    } else focusHeading();
  });
}

watch([folders, checkError], () => {
  if (checkError.value) clearInstallProblem();
  handOffPlanFocus();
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
  // Skill Choices decide which of these Targets start ticked. Any changed
  // while the Skill is being found are caught up with once the preview shows.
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
    selectedTargetIds.value = enabledTargets
      .filter(({ skillChoice }) =>
        choiceAllows(skillChoice, preview.repository)
      )
      .map((target) => target.id);
    folderChoices.value = new Map(
      skill && isNewToLibrary(skill) ? [[skill.name, skill.source.path]] : []
    );
    state.value = { step: "previewing", preview, enabledTargets };
    const count = distinctSkillCount.value;
    const folderCount = preview.skills.length;
    const rejected = preview.rejectedFolders.length;
    const noTargets = !enabledTargets.length && hasInstallableSkills.value;
    announcePreview(
      `Found ${countLabel(count, "Skill")}` +
        (folderCount > count ? ` in ${folderCount} folders.` : ".") +
        (rejected ? ` ${countLabel(rejected, "folder")} rejected.` : "") +
        (noTargets ? " Library only." : "")
    );
    if (flow.value?.contains(document.activeElement)) await showStep();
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

// A Skill Choice made or changed in the meantime decides again, because it's
// the user's latest answer.
function followChangedChoices(
  shown: { preview: SourcePreview; enabledTargets: Target[] },
  enabledTargets: Target[],
  selected: BuiltInTargetId[]
) {
  const { repository } = shown.preview;
  return enabledTargets
    .filter(({ id, skillChoice }) => {
      const before = shown.enabledTargets.find((target) => target.id === id);
      return skillChoice &&
        JSON.stringify(skillChoice) !== JSON.stringify(before?.skillChoice)
        ? choiceCovers(skillChoice, repository)
        : selected.includes(id);
    })
    .map((target) => target.id);
}

// Otherwise only drop disabled Targets. A new Target is offered unticked, and a
// selection made while the read was in flight still counts.
const targetRefresh = useBackgroundRefresh(
  () =>
    state.value.step === "previewing" || state.value.step === "reviewing"
      ? state.value
      : undefined,
  () => {
    retryTargetsOnReturn = true;
    const rescan = !restoringBatch;
    restoringBatch = false;
    return bridge.listTargets().then((targets) => ({ targets, rescan }));
  },
  (shown, { targets, rescan }) => {
    retryTargetsOnReturn = false;
    const selected = selectedTargetIds.value;
    const { enabledTargets, remaining } = refreshSelection(targets, selected);
    const next = followChangedChoices(shown, enabledTargets, remaining);
    const changed =
      next.length !== selected.length ||
      next.some((id) => !selected.includes(id));
    if (changed) selectedTargetIds.value = next;
    if (rescan || changed) refreshFolders();
    state.value = { ...shown, enabledTargets };
    handOffPlanFocus();
  }
);
function focusHeading() {
  if (state.value.step === "entering-source" && sourceInput.value.trim())
    return repositoryInput.value?.focus();
  focusScreenHeading(heading.value);
}
defineExpose({ refreshTargets: targetRefresh.request, focusHeading });

async function proceed(event: MouseEvent) {
  if (!chosenSkills.value.length || checking.value || checkError.value) return;
  if (state.value.step === "previewing") {
    clearInstallProblem();
    state.value = { ...state.value, step: "reviewing" };
    return showStep();
  }
  // The sticky Install action can appear directly under the pointer after
  // Review. Never treat the second click of a double-click as confirmation.
  if (state.value.step !== "reviewing" || event.detail > 1) return;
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
        installError.value = hasInstallableSkills.value
          ? "The installation has changed. Review the updated plan before installing."
          : "The installation has changed. No Skills are available to add.";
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
  } finally {
    if (state.value.step === "previewing") {
      await nextTick();
      if (
        visible &&
        (document.activeElement === installButton.value ||
          document.activeElement === document.body)
      ) {
        if (retryButton.value) retryButton.value.focus();
        else focusScreenHeading(installProblem.value);
      }
    }
  }
}
</script>

<template>
  <div ref="flow" class="add-skill">
    <header v-if="!reviewing && !hasInstallableSkills" class="screen-header">
      <div>
        <h1 ref="heading">Add Skill</h1>
        <p v-if="!shownPreview" class="screen-intro">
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
        @click="cancel"
      >
        Cancel
      </button>
    </header>
    <template v-else>
      <div class="install-steps">
        <span v-if="!reviewing" class="install-step" aria-current="step">
          <span aria-hidden="true">1</span> Select
        </span>
        <button
          v-else
          type="button"
          class="install-step"
          :aria-disabled="busy || undefined"
          @click="back"
        >
          <span aria-hidden="true"><OutlineIcon name="check" /></span>
          Select
        </button>
        <span
          class="install-step"
          :aria-current="reviewing ? 'step' : undefined"
          ><span aria-hidden="true">2</span> Review</span
        >
        <button
          type="button"
          :aria-disabled="busy || undefined"
          @click="cancel"
        >
          Cancel
        </button>
      </div>
      <header>
        <h1 ref="heading">{{ stepCopy.title }}</h1>
        <p v-if="stepCopy.intro" class="screen-intro">{{ stepCopy.intro }}</p>
      </header>
    </template>
    <template v-if="!shownPreview">
      <form class="source-form" @submit.prevent="findSkill">
        <label :for="sourceInputId" class="field-label"
          >GitHub repository</label
        >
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
            GitHub sign-in is unavailable. You can still use public
            repositories.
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
    </template>
    <template v-else-if="'preview' in state">
      <div
        v-if="installError"
        ref="installProblem"
        :id="problemId"
        role="alert"
        class="error-message"
      >
        {{ installError }}
      </div>
      <template v-if="!reviewing">
        <div
          v-if="hasInstallableSkills && state.enabledTargets.length"
          role="group"
          aria-label="Install copies in"
        >
          <div ref="targetChoice" class="target-choice">
            <label
              v-for="target in state.enabledTargets"
              :key="target.id"
              class="target-option"
            >
              <input
                type="checkbox"
                v-model="selectedTargetIds"
                :value="target.id"
                :aria-describedby="noteId(target)"
                @change="clearInstallProblem"
              />
              <OutlineIcon
                :name="selectedTargetIds.includes(target.id) ? 'check' : 'add'"
              />
              <TargetIcon :id="target.id" /> {{ target.name }}
            </label>
          </div>
          <p v-if="skillChoiceNote" class="target-note">
            {{ skillChoiceNote }}
          </p>
          <SharedFolderNotes
            :targets="state.enabledTargets"
            :note-id="noteId"
          />
        </div>
        <div
          v-else-if="hasInstallableSkills"
          class="skill-destination no-targets-note"
        >
          <div>
            <h2>Library only</h2>
            <p :id="libraryOnlyId">
              Loadout isn’t managing Skills for any AI tools.
              {{ onlySkill ? "This Skill" : "These Skills" }} won’t be installed
              in an AI tool yet.
            </p>
          </div>
          <button
            type="button"
            class="secondary-button"
            :aria-describedby="libraryOnlyId"
            @click="emit('showTargets')"
          >
            Choose AI Tools
          </button>
        </div>
        <SkillPreviewDetails v-if="onlySkill" :preview="onlySkill" />
        <SkillPicker
          v-else
          v-model="folderChoices"
          :preview="shownPreview"
          :selected-count="chosenSkills.length"
          @update:model-value="clearInstallProblem"
        />
      </template>
      <template v-else-if="!checkError && !loading">
        <FolderReview
          v-if="folders.length"
          ref="folderReview"
          v-model="approved"
          :targets="destinations"
          :folders="folders"
          :disabled="busy || checking"
        />
        <section v-else class="install-plan" aria-label="Installation plan">
          <div>
            <OutlineIcon name="library" /><strong>Library</strong
            ><span>{{ skillCount }}</span>
          </div>
          <div v-for="target in destinations" :key="target.id">
            <TargetIcon :id="target.id" /><strong>{{ target.name }}</strong
            ><span>{{ skillCount }}</span>
          </div>
          <details>
            <summary>View selected Skills</summary>
            <p>{{ chosenSkills.map((skill) => skill.name).join(", ") }}</p>
          </details>
        </section>
      </template>
      <div
        v-if="hasInstallableSkills"
        ref="installFooter"
        class="install-footer"
      >
        <button
          v-if="reviewing"
          type="button"
          class="secondary-button"
          :aria-disabled="busy || undefined"
          @click="back"
        >
          <OutlineIcon name="chevron-right" />Back
        </button>
        <div
          v-if="checkError"
          :id="checkErrorId"
          role="alert"
          class="error-message"
        >
          {{ checkError }}
        </div>
        <div
          v-else-if="installMessage"
          :id="summaryId"
          class="install-progress"
        >
          <OutlineIcon name="refresh" class="spinning" />{{ installMessage }}
        </div>
        <div v-else class="install-summary">
          <template v-if="!reviewing || loading">
            <strong :id="summaryId">{{ skillCount }} selected</strong>
            <span :id="detailId">{{ selectionDetail }}</span>
          </template>
          <template v-else>
            <strong :id="summaryId"
              >{{ skillCount }} ·
              {{ destinations.length ? toolCount : "Library only" }}</strong
            >
            <span
              v-if="folders.length"
              :id="detailId"
              :class="{ 'replacement-warning': approved.size }"
            >
              <OutlineIcon v-if="approved.size" name="warning" />{{
                impact(approved.size)
              }}
            </span>
            <span v-else :id="detailId">{{ shownPreview.repository }}</span>
          </template>
        </div>
        <button
          v-if="checkError"
          ref="retryButton"
          type="button"
          class="secondary-button"
          :aria-describedby="checkErrorId"
          @click="refreshFolders"
        >
          Retry
        </button>
        <button
          v-else
          :key="actionKey"
          ref="installButton"
          type="button"
          :class="
            reviewing && approved.size ? 'danger-button' : 'primary-button'
          "
          :aria-describedby="
            [summaryId, !installMessage && detailId, installError && problemId]
              .filter(Boolean)
              .join(' ')
          "
          :disabled="!chosenSkills.length"
          :aria-disabled="busy || checking || undefined"
          :aria-busy="checking || undefined"
          @mousedown="reviewing && $event.detail > 1 && $event.preventDefault()"
          @click="proceed"
        >
          {{ actionLabel }}
          <OutlineIcon v-if="!reviewing" name="chevron-right" />
        </button>
      </div>
    </template>
  </div>
</template>
