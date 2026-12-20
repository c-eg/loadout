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

type FolderCheck =
  | { kind: "checking"; folders: ExistingFolder[] }
  | { kind: "failed"; message: string }
  | { kind: "ready"; folders: ExistingFolder[] };

export function useInstallPlan(
  skills: Ref<SkillPreview[]>,
  targets: Ref<BuiltInTargetId[]>
) {
  const bridge = useLoadoutBridge();
  const state = shallowRef<FolderCheck>({ kind: "ready", folders: [] });
  const folders = computed(() =>
    state.value.kind === "failed" ? [] : state.value.folders
  );
  const checking = computed(() => state.value.kind === "checking");
  const checkError = computed(() =>
    state.value.kind === "failed" ? state.value.message : undefined
  );
  const approved = shallowRef(new Set<string>());
  // Replacing view state during submission must not trigger another check.
  const selection = computed(() =>
    JSON.stringify([
      skills.value.map((skill) => [skill.name, skill.source]),
      targets.value,
    ])
  );
  let revision = 0;

  function retain(keys: Set<string>) {
    approved.value = new Set([...approved.value].filter((k) => keys.has(k)));
  }

  async function check(
    reason: "selection" | "refresh" | "submit" = "selection"
  ) {
    const current = ++revision;
    const previous = folders.value;
    const selected = new Map(skills.value.map((skill) => [skill.name, skill]));
    const ids = [...targets.value];
    if (reason !== "submit") {
      // Prune before awaiting the read. Even a quick removal and reselection
      // must require new consent for that placement.
      retain(
        new Set(
          skills.value.flatMap((skill) => ids.map((id) => key(skill, id)))
        )
      );
      if (!selected.size || !ids.length) {
        state.value = { kind: "ready", folders: [] };
        return previous.length === 0;
      }
      state.value = {
        kind: "checking",
        folders: reason === "refresh" ? previous : [],
      };
    }
    try {
      const collisions = await bridge.findUnmanagedCollisions(
        [...selected.keys()],
        ids
      );
      if (current !== revision) return false;
      const result = collisions.map((folder) => ({
        ...folder,
        key: key(selected.get(folder.skillName)!, folder.target.id),
      }));
      const keys = new Set(result.map((folder) => folder.key));
      retain(keys);
      state.value = { kind: "ready", folders: result };
      return (
        previous.length === result.length &&
        previous.every((folder) => keys.has(folder.key))
      );
    } catch (error) {
      if (current === revision)
        state.value = {
          kind: "failed",
          message: "Couldn’t check existing folders. " + messageOf(error),
        };
      return false;
    }
  }
  watch(selection, () => check(), { immediate: true });

  const requests = computed<InstallSkillRequest[]>(() =>
    skills.value.map(({ name, source }) => {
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
        skills.value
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
    checkError,
    checkFolders: () => check(),
    refreshFolders: () => check("refresh"),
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
