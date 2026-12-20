import { computed, shallowRef, watch, type Ref } from "vue";
import type {
  BuiltInTargetId,
  SkillPreview,
  UnmanagedCollision,
  InstallSkillRequest,
} from "../../../shared/loadout-bridge";
import { messageOf } from "../../../shared/error-message";
import { useLoadoutBridge } from "../loadout-bridge";

export interface ExistingFolder extends UnmanagedCollision {
  key: string;
}

function key(skill: SkillPreview, targetId: BuiltInTargetId) {
  return JSON.stringify([skill.source, skill.name, targetId]);
}

interface Coverage {
  names: Set<string>;
  targets: BuiltInTargetId[];
}

interface FolderSnapshot extends Coverage {
  collisions: UnmanagedCollision[];
}

type FolderCheck =
  | { kind: "idle"; snapshot?: never }
  | { kind: "failed"; message: string; snapshot?: FolderSnapshot }
  | {
      kind: "checking";
      scan: Coverage;
      snapshot?: FolderSnapshot;
      loading: boolean;
    }
  | { kind: "ready"; snapshot: FolderSnapshot };

export function useInstallPlan(
  installableSkills: Ref<SkillPreview[]>,
  chosenSkills: Ref<SkillPreview[]>,
  targets: Ref<BuiltInTargetId[]>
) {
  const bridge = useLoadoutBridge();
  const state = shallowRef<FolderCheck>({ kind: "idle" });
  const checking = computed(() => state.value.kind === "checking");
  const loading = computed(
    () => state.value.kind === "checking" && state.value.loading
  );
  const checkError = computed(() =>
    state.value.kind === "failed" ? state.value.message : undefined
  );

  // Existence depends on name and Target. Keep the last read intact while
  // filtering it for the picker, even during a refresh. Consent also depends
  // on the exact Source and must never come back with a reselected folder.
  const folders = shallowRef<ExistingFolder[]>([]);
  const approved = shallowRef(new Set<string>());
  function updateFolders() {
    const selected = new Map(
      chosenSkills.value.map((skill) => [skill.name, skill])
    );
    const result: ExistingFolder[] = [];
    for (const folder of state.value.snapshot?.collisions ?? []) {
      const skill = selected.get(folder.skillName);
      if (skill && targets.value.includes(folder.target.id))
        result.push({ ...folder, key: key(skill, folder.target.id) });
    }
    const keys = new Set(result.map((folder) => folder.key));
    approved.value = new Set([...approved.value].filter((k) => keys.has(k)));
    folders.value = result;
    return keys;
  }

  async function check(reason: "preview" | "submit") {
    const previous = folders.value;
    const { snapshot } = state.value;
    // One preview read covers subsequent picker edits. Always check the
    // exact selection again before allowing an install.
    const candidates =
      reason === "submit" ? chosenSkills.value : installableSkills.value;
    const names = new Set(candidates.map((skill) => skill.name));
    const ids = [...targets.value];
    const scan = { names, targets: ids };
    // A normal background refresh can keep showing a verified result. After
    // failure retain approvals for reconciliation but hide stale placements.
    const pending = {
      kind: "checking" as const,
      scan,
      snapshot,
      loading:
        reason === "preview" &&
        (state.value.kind === "failed" ||
          loading.value ||
          !coversSelection(snapshot)),
    };
    state.value = pending;
    try {
      const result = await bridge.findUnmanagedCollisions([...names], ids);
      if (state.value !== pending) return false;
      // Submission only re-reads the chosen Skills. If it stops for review,
      // the remaining rows still have their preview and can be toggled locally.
      const retained = reason === "submit" ? snapshot : undefined;
      const unchecked = retained?.collisions.filter(
        (folder) =>
          !names.has(folder.skillName) && ids.includes(folder.target.id)
      );
      state.value = {
        kind: "ready",
        snapshot: {
          names: retained?.names ?? names,
          targets: ids,
          collisions: unchecked ? result.concat(unchecked) : result,
        },
      };
      const keys = updateFolders();
      return (
        previous.length === keys.size &&
        previous.every((folder) => keys.has(folder.key))
      );
    } catch (error) {
      if (state.value === pending)
        state.value = {
          kind: "failed",
          snapshot,
          message: "Couldn’t check existing folders. " + messageOf(error),
        };
      return false;
    }
  }

  function refreshFolders() {
    if (chosenSkills.value.length && targets.value.length)
      return check("preview");
    else state.value = { kind: "idle" };
  }

  function coversSelection(scan?: Coverage) {
    return (
      !!scan &&
      targets.value.every((id) => scan.targets.includes(id)) &&
      chosenSkills.value.every((skill) => scan.names.has(skill.name))
    );
  }

  // Replacing view state during submission must not trigger another check.
  const selection = computed(() =>
    JSON.stringify([
      installableSkills.value.length > 0,
      chosenSkills.value.map((skill) => [skill.name, skill.source]),
      targets.value,
    ])
  );
  watch(
    selection,
    () => {
      if (!installableSkills.value.length) state.value = { kind: "idle" };
      updateFolders();
      const current = state.value;
      if (current.kind === "ready" && coversSelection(current.snapshot)) return;
      // Don't wait for a deselected AI tool or let its failure block the others.
      if (
        current.kind === "checking" &&
        chosenSkills.value.length &&
        current.scan.targets.length === targets.value.length &&
        coversSelection(current.scan)
      )
        return;
      refreshFolders();
    },
    { immediate: true }
  );

  const requests = computed<InstallSkillRequest[]>(() =>
    chosenSkills.value.map(({ name, source }) => {
      const conflicts = folders.value.filter((f) => f.skillName === name);
      const kept = conflicts
        .filter((f) => !approved.value.has(f.key))
        .map((f) => f.target.id);
      return {
        source,
        targetIds: targets.value.filter((id) => !kept.includes(id)),
        overwriteUnmanagedSkillIn: conflicts
          .filter((f) => approved.value.has(f.key))
          .map((f) => f.target.id),
      };
    })
  );
  const withoutPlacement = computed(
    () =>
      new Set(
        chosenSkills.value
          .filter((_, i) => !requests.value[i]!.targetIds.length)
          .map((s) => s.name)
      )
  );
  const replaceCount = computed(
    () =>
      requests.value.filter((r) => r.overwriteUnmanagedSkillIn?.length).length
  );
  return {
    folders,
    approved,
    requests,
    checking,
    loading,
    checkError,
    refreshFolders,
    planUnchanged: () => check("submit"),
    withoutPlacement,
    replaceCount,
  };
}

export function impact(count: number) {
  return count
    ? `Installing will permanently delete all files in ${count} selected ${count === 1 ? "folder" : "folders"}.`
    : "All existing folders will be kept.";
}
