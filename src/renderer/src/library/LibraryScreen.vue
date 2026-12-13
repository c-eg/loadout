<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef } from "vue";
import { messageOf } from "../../../shared/error-message";
import type {
  ActiveTarget,
  LibrarySkill,
  SkillTargetChange,
  Target,
  TargetReference,
  UnmanagedSkill,
} from "../../../shared/loadout-bridge";
import ConfirmationDialog from "../dialogs/ConfirmationDialog.vue";
import { useLoadoutBridge } from "../loadout-bridge";
import AddSkillFlow from "./AddSkillFlow.vue";
import ManagedSkillRow from "./ManagedSkillRow.vue";
import UnmanagedCollisionDialog from "./UnmanagedCollisionDialog.vue";
import UnmanagedSkillList from "./UnmanagedSkillList.vue";

interface LibraryOverview {
  skills: LibrarySkill[];
  enabledTargets: Target[];
  unmanagedSkills: UnmanagedSkill[];
}

type Feedback =
  | { kind: "none" }
  | { kind: "status"; message: string }
  | { kind: "error"; message: string };

type PendingChoice =
  | { kind: "unmanaged-collision"; skill: LibrarySkill; target: Target }
  | { kind: "turn-off-modified-copy"; skill: LibrarySkill; target: Target }
  | { kind: "discard-modified-copy"; skill: LibrarySkill; target: Target }
  | { kind: "remove-from-library"; skill: LibrarySkill; explanation: string }
  | { kind: "remove-unmanaged-skill"; skill: UnmanagedSkill };

type Activity =
  | { kind: "idle"; feedback: Feedback }
  | { kind: "working" }
  | { kind: "choosing"; choice: PendingChoice };

type ChangeOutcome = Exclude<Activity, { kind: "working" }>;

type LibraryScreenState =
  | { view: "loading" }
  | { view: "loaded"; overview: LibraryOverview; activity: Activity }
  | { view: "adding"; overview: LibraryOverview }
  | { view: "failed"; message: string };

const bridge = useLoadoutBridge();
const state = shallowRef<LibraryScreenState>({ view: "loading" });
const conjunction = new Intl.ListFormat("en", { type: "conjunction" });
const noFeedback: Feedback = { kind: "none" };
const idle: Activity = { kind: "idle", feedback: noFeedback };

const shownFeedback = computed(() =>
  state.value.view === "loaded" && state.value.activity.kind === "idle"
    ? state.value.activity.feedback
    : noFeedback
);
const statusMessage = computed(() =>
  shownFeedback.value.kind === "status" ? shownFeedback.value.message : ""
);
const errorMessage = computed(() => {
  if (state.value.view === "failed") {
    return state.value.message;
  }
  return shownFeedback.value.kind === "error"
    ? shownFeedback.value.message
    : "";
});
const working = computed(
  () => state.value.view === "loaded" && state.value.activity.kind === "working"
);
const pendingChoice = computed(() =>
  state.value.view === "loaded" && state.value.activity.kind === "choosing"
    ? state.value.activity.choice
    : undefined
);

async function readOverview(): Promise<LibraryOverview> {
  const [skills, targets, unmanagedSkills] = await Promise.all([
    bridge.listLibrarySkills(),
    bridge.listTargets(),
    bridge.listUnmanagedSkills(),
  ]);
  return {
    skills,
    enabledTargets: targets.filter((target) => target.enabled),
    unmanagedSkills,
  };
}

async function loadLibrary(feedback = noFeedback) {
  try {
    state.value = {
      view: "loaded",
      overview: await readOverview(),
      activity: { kind: "idle", feedback },
    };
  } catch (error) {
    state.value = {
      view: "failed",
      message: `loadout couldn't open your Library: ${messageOf(error)}`,
    };
  }
}

// Target copies can change in other apps while loadout is open.
async function refreshOverview() {
  const shown = state.value;
  if (shown.view !== "loaded" || shown.activity.kind !== "idle") {
    return;
  }
  let overview: LibraryOverview;
  try {
    overview = await readOverview();
  } catch {
    return;
  }
  if (state.value === shown) {
    state.value = { ...shown, overview };
  }
}

function settle(feedback: Feedback) {
  if (state.value.view !== "loaded") {
    return;
  }
  state.value = { ...state.value, activity: { kind: "idle", feedback } };
}

function askToChoose(choice: PendingChoice) {
  if (state.value.view !== "loaded" || state.value.activity.kind !== "idle") {
    return;
  }
  state.value = { ...state.value, activity: { kind: "choosing", choice } };
}

function done(message: string): ChangeOutcome {
  return { kind: "idle", feedback: { kind: "status", message } };
}

async function runChange(
  change: () => Promise<ChangeOutcome>,
  describeFailure: (message: string) => string
) {
  if (
    state.value.view !== "loaded" ||
    state.value.activity.kind === "working"
  ) {
    return;
  }
  state.value = { ...state.value, activity: { kind: "working" } };
  let outcome: ChangeOutcome;
  try {
    outcome = await change();
  } catch (error) {
    outcome = {
      kind: "idle",
      feedback: { kind: "error", message: describeFailure(messageOf(error)) },
    };
  }
  if (outcome.kind === "choosing") {
    if (state.value.view === "loaded") {
      state.value = { ...state.value, activity: outcome };
    }
    return;
  }
  await loadLibrary(outcome.feedback);
}

function describeAddedSkills(skills: LibrarySkill[]): string {
  const skillNamesByTargets = new Map<string, string[]>();
  for (const skill of skills) {
    const targets = conjunction.format(namesOf(skill.activeTargets));
    skillNamesByTargets.set(targets, [
      ...(skillNamesByTargets.get(targets) ?? []),
      skill.name,
    ]);
  }
  return [...skillNamesByTargets]
    .map(([targets, skillNames]) => {
      const names = conjunction.format(skillNames);
      const verb = skillNames.length === 1 ? "was" : "were";
      return targets === ""
        ? `${names} ${verb} added to your Library.`
        : `${names} ${verb} installed in ${targets}.`;
    })
    .join(" ");
}

async function applySkillTargetChange(
  change: SkillTargetChange,
  target: Target
): Promise<ChangeOutcome> {
  await bridge.setSkillActiveInTarget(change);
  return done(
    change.active
      ? `${change.skillName} is now active in ${target.name}.`
      : `${change.skillName} is no longer active in ${target.name}.`
  );
}

function describeChangeFailure(skill: LibrarySkill, target: Target) {
  return (message: string) =>
    `loadout couldn't change ${skill.name} in ${target.name}: ${message}`;
}

function onToggle(skill: LibrarySkill, target: Target, active: boolean) {
  const reference = { skillName: skill.name, targetId: target.id };
  void runChange(
    async () => {
      if (!active) {
        if ((await bridge.checkTargetCopy(reference)) === "modified") {
          return {
            kind: "choosing",
            choice: { kind: "turn-off-modified-copy", skill, target },
          };
        }
        return applySkillTargetChange({ ...reference, active }, target);
      }
      const collisions = await bridge.findUnmanagedCollisions(
        [skill.name],
        [target.id]
      );
      if (collisions.length > 0) {
        return {
          kind: "choosing",
          choice: { kind: "unmanaged-collision", skill, target },
        };
      }
      return applySkillTargetChange({ ...reference, active }, target);
    },
    describeChangeFailure(skill, target)
  );
}

function overwriteUnmanagedSkill(skill: LibrarySkill, target: Target) {
  void runChange(
    () =>
      applySkillTargetChange(
        {
          skillName: skill.name,
          targetId: target.id,
          active: true,
          overwriteUnmanagedSkill: true,
        },
        target
      ),
    describeChangeFailure(skill, target)
  );
}

function deleteModifiedCopy(skill: LibrarySkill, target: Target) {
  void runChange(
    () =>
      applySkillTargetChange(
        {
          skillName: skill.name,
          targetId: target.id,
          active: false,
          deleteModifiedCopy: true,
        },
        target
      ),
    describeChangeFailure(skill, target)
  );
}

function skipTarget(skill: LibrarySkill, target: Target) {
  settle({
    kind: "status",
    message: `Skipped ${target.name}. Its Unmanaged Skill ${skill.name} was left as it is.`,
  });
}

function restoreCopy(
  skill: LibrarySkill,
  target: Target,
  overwriteModifiedCopy: boolean
) {
  void runChange(
    async () => {
      await bridge.restoreTargetCopy({
        skillName: skill.name,
        targetId: target.id,
        overwriteModifiedCopy,
      });
      return done(
        `${skill.name} in ${target.name} was restored from your Library.`
      );
    },
    (message) =>
      `loadout couldn't restore ${skill.name} in ${target.name}: ${message}`
  );
}

function keepLocalCopy(skill: LibrarySkill, target: Target) {
  void runChange(
    async () => {
      await bridge.stopManagingTargetCopy({
        skillName: skill.name,
        targetId: target.id,
      });
      return done(
        `loadout stopped managing ${skill.name} in ${target.name} and left its files as they are.`
      );
    },
    describeChangeFailure(skill, target)
  );
}

function namesOf(targets: TargetReference[]): string[] {
  return targets.map((target) => target.name);
}

function namesWithCopy(
  skill: LibrarySkill,
  copy: ActiveTarget["copy"]
): string[] {
  return namesOf(skill.activeTargets.filter((target) => target.copy === copy));
}

function describeModifiedCopiesLeftOnDisk(
  targetNames: string[],
  outcome: "will leave" | "left"
): string[] {
  if (targetNames.length === 0) {
    return [];
  }
  return [
    targetNames.length === 1
      ? `Its copy in ${targetNames[0]} has changes made outside loadout, so loadout ${outcome} it on disk.`
      : `Its copies in ${conjunction.format(targetNames)} have changes made outside loadout, so loadout ${outcome} them on disk.`,
  ];
}

function explainRemovalFromLibrary(skill: LibrarySkill): string {
  const removedFrom = namesWithCopy(skill, "synced");
  const keptIn = namesWithCopy(skill, "not-checked");
  const sentences = [
    removedFrom.length > 0
      ? `loadout will delete ${skill.name} from your Library and remove its ${removedFrom.length === 1 ? "copy" : "copies"} from ${conjunction.format(removedFrom)}.`
      : `loadout will delete ${skill.name} from your Library.`,
  ];
  if (skill.activeTargets.length === 0) {
    sentences.push("It isn't active in any Target.");
  }
  sentences.push(
    ...describeModifiedCopiesLeftOnDisk(
      namesWithCopy(skill, "modified"),
      "will leave"
    )
  );
  if (keptIn.length === 1) {
    sentences.push(
      `Its copy in ${keptIn[0]} stays on disk because ${keptIn[0]} isn't enabled.`
    );
  } else if (keptIn.length > 1) {
    sentences.push(
      `Its copies in ${conjunction.format(keptIn)} stay on disk because those Targets aren't enabled.`
    );
  }
  return sentences.join(" ");
}

function confirmRemovalFromLibrary(skill: LibrarySkill) {
  askToChoose({
    kind: "remove-from-library",
    skill,
    explanation: explainRemovalFromLibrary(skill),
  });
}

function removeFromLibrary(skill: LibrarySkill) {
  void runChange(
    async () => {
      const { keptModifiedCopies } = await bridge.removeSkillFromLibrary(
        skill.name
      );
      return done(
        [
          `${skill.name} was removed from your Library.`,
          ...describeModifiedCopiesLeftOnDisk(
            namesOf(keptModifiedCopies),
            "left"
          ),
        ].join(" ")
      );
    },
    (message) =>
      `loadout couldn't remove ${skill.name} from your Library: ${message}`
  );
}

function toReference(skill: UnmanagedSkill) {
  return { targetId: skill.target.id, name: skill.name };
}

async function openUnmanagedSkillFolder(skill: UnmanagedSkill) {
  try {
    await bridge.openUnmanagedSkillFolder(toReference(skill));
  } catch (error) {
    settle({
      kind: "error",
      message: `loadout couldn't open the ${skill.name} folder: ${messageOf(error)}`,
    });
  }
}

function removeUnmanagedSkill(skill: UnmanagedSkill) {
  void runChange(
    async () => {
      await bridge.removeUnmanagedSkill(toReference(skill));
      return done(`${skill.name} was removed from ${skill.target.name}.`);
    },
    (message) =>
      `loadout couldn't remove ${skill.name} from ${skill.target.name}: ${message}`
  );
}

function startAdding() {
  if (state.value.view !== "loaded") {
    return;
  }
  state.value = { view: "adding", overview: state.value.overview };
}

function cancelAdding() {
  if (state.value.view !== "adding") {
    return;
  }
  state.value = {
    view: "loaded",
    overview: state.value.overview,
    activity: idle,
  };
}

async function onSkillsAdded(skills: LibrarySkill[]) {
  await loadLibrary({ kind: "status", message: describeAddedSkills(skills) });
}

onMounted(() => {
  window.addEventListener("focus", refreshOverview);
  void loadLibrary();
});
onUnmounted(() => window.removeEventListener("focus", refreshOverview));
</script>

<template>
  <div class="library-screen">
    <AddSkillFlow
      v-if="state.view === 'adding'"
      @added="onSkillsAdded"
      @cancel="cancelAdding"
    />
    <template v-else>
      <header class="screen-header">
        <div>
          <h1>Library</h1>
          <p class="screen-intro">
            Skills loadout manages for you, and the Targets each one is active
            in.
          </p>
        </div>
        <button
          v-if="state.view === 'loaded'"
          type="button"
          class="primary-button"
          :disabled="working"
          @click="startAdding"
        >
          Add Skill
        </button>
      </header>
      <p v-if="errorMessage" role="alert" class="error-message">
        {{ errorMessage }}
      </p>
      <p v-if="state.view === 'loading'">Opening your Library…</p>
      <template v-else-if="state.view === 'loaded'">
        <p v-if="state.overview.skills.length === 0" class="library-empty">
          Your Library is empty. Add a Skill from GitHub to get started.
        </p>
        <ul v-else class="skill-list" aria-label="Skills">
          <ManagedSkillRow
            v-for="skill in state.overview.skills"
            :key="skill.name"
            :skill="skill"
            :enabled-targets="state.overview.enabledTargets"
            :busy="working"
            @toggle="(target, active) => onToggle(skill, target, active)"
            @remove="confirmRemovalFromLibrary(skill)"
            @discard-changes="
              (target) =>
                askToChoose({ kind: 'discard-modified-copy', skill, target })
            "
            @keep-local-copy="(target) => keepLocalCopy(skill, target)"
            @restore="(target) => restoreCopy(skill, target, false)"
          />
        </ul>
        <UnmanagedSkillList
          v-if="state.overview.unmanagedSkills.length > 0"
          :skills="state.overview.unmanagedSkills"
          :busy="working"
          @open="openUnmanagedSkillFolder"
          @remove="
            (skill) => askToChoose({ kind: 'remove-unmanaged-skill', skill })
          "
        />
      </template>
    </template>
    <p role="status" class="status-message">{{ statusMessage }}</p>
    <UnmanagedCollisionDialog
      v-if="pendingChoice?.kind === 'unmanaged-collision'"
      :skill-name="pendingChoice.skill.name"
      :target-name="pendingChoice.target.name"
      @skip="skipTarget(pendingChoice.skill, pendingChoice.target)"
      @overwrite="
        overwriteUnmanagedSkill(pendingChoice.skill, pendingChoice.target)
      "
    />
    <ConfirmationDialog
      v-else-if="pendingChoice?.kind === 'turn-off-modified-copy'"
      :title="`${pendingChoice.target.name}'s copy of ${pendingChoice.skill.name} has changes made outside loadout`"
      alternative-label="Keep local copy (stop managing)"
      confirm-label="Delete and turn off"
      @confirm="deleteModifiedCopy(pendingChoice.skill, pendingChoice.target)"
      @alternative="keepLocalCopy(pendingChoice.skill, pendingChoice.target)"
      @cancel="settle(noFeedback)"
    >
      <p>
        Turning {{ pendingChoice.skill.name }} off in
        {{ pendingChoice.target.name }} deletes that copy, including those
        changes. Keep the local copy instead to stop managing it and leave its
        files as they are.
      </p>
    </ConfirmationDialog>
    <ConfirmationDialog
      v-else-if="pendingChoice?.kind === 'discard-modified-copy'"
      :title="`Discard the changes to ${pendingChoice.target.name}'s copy of ${pendingChoice.skill.name}?`"
      confirm-label="Discard changes"
      @confirm="restoreCopy(pendingChoice.skill, pendingChoice.target, true)"
      @cancel="settle(noFeedback)"
    >
      <p>
        loadout will replace it with the copy in your Library. This permanently
        deletes the changes made to it outside loadout.
      </p>
    </ConfirmationDialog>
    <ConfirmationDialog
      v-else-if="pendingChoice?.kind === 'remove-from-library'"
      :title="`Remove ${pendingChoice.skill.name} from your Library?`"
      confirm-label="Remove from Library"
      @confirm="removeFromLibrary(pendingChoice.skill)"
      @cancel="settle(noFeedback)"
    >
      <p>{{ pendingChoice.explanation }}</p>
    </ConfirmationDialog>
    <ConfirmationDialog
      v-else-if="pendingChoice?.kind === 'remove-unmanaged-skill'"
      :title="`Remove ${pendingChoice.skill.name} from ${pendingChoice.skill.target.name}?`"
      confirm-label="Remove"
      @confirm="removeUnmanagedSkill(pendingChoice.skill)"
      @cancel="settle(noFeedback)"
    >
      <p>
        This permanently deletes {{ pendingChoice.skill.folder }} from your
        computer. loadout didn't install this Skill, so it can't put it back.
      </p>
    </ConfirmationDialog>
  </div>
</template>
