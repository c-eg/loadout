import { computed, ref, shallowRef, watch, type Ref } from "vue";
import { messageOf } from "../../../shared/error-message";
import type {
  PlacementConflict,
  TargetReference,
} from "../../../shared/loadout-bridge";
import type { KeepOrReplaceAnswer } from "../KeepOrReplace.vue";
import { useLoadoutBridge } from "../loadout-bridge";

type Look =
  { kind: "looking" } | { kind: "failed"; message: string } | { kind: "ready" };

// A folder that changes in any way needs another look, like a new folder.
export function folderKey(conflict: PlacementConflict) {
  const { skillName, target, kind } = conflict;

  return JSON.stringify([
    skillName,
    target.id,
    kind,
    kind === "unmanaged-skill" && conflict.version,
  ]);
}

// What is already where the chosen Skills would go, and what the user wants
// done about each of them.
export function useExistingFolders(
  names: Ref<string[]>,
  targets: Ref<TargetReference[]>,
  isRelevant: (conflict: PlacementConflict) => boolean
) {
  const bridge = useLoadoutBridge();
  const look = shallowRef<Look>({ kind: "looking" });
  const conflicts = shallowRef<PlacementConflict[]>([]);
  const answers = ref<Record<string, KeepOrReplaceAnswer>>({});
  const relevant = computed(() => conflicts.value.filter(isRelevant));
  const replaceable = computed(() =>
    relevant.value.filter(({ kind }) => kind === "unmanaged-skill")
  );

  // Whether the folders the user decided about are still the ones there.
  async function lookAgain(): Promise<boolean> {
    const current = (look.value = { kind: "looking" } as Look);
    const before = replaceable.value.map(folderKey);

    try {
      const found = await bridge.findPlacementConflicts(
        [...names.value],
        targets.value.map(({ id }) => id)
      );

      if (look.value !== current) {
        return false;
      }

      conflicts.value = found;
      look.value = { kind: "ready" };
      const after = replaceable.value.map(folderKey);

      return (
        before.length === after.length &&
        after.every((key) => before.includes(key))
      );
    } catch (error) {
      if (look.value === current) {
        look.value = {
          kind: "failed",
          message: `Loadout couldn't check for existing folders: ${messageOf(error)}`,
        };
      }

      return false;
    }
  }

  watch(
    () => JSON.stringify([names.value, targets.value.map(({ id }) => id)]),
    () => void lookAgain(),
    { immediate: true }
  );

  // An answer belongs to one Skill in one AI tool. Leaving either out, or the
  // folder changing, takes the answer back.
  watch(relevant, (current) => {
    const keys = new Set(current.map(folderKey));
    answers.value = Object.fromEntries(
      Object.entries(answers.value).filter(([key]) => keys.has(key))
    );
  });

  function answerOf(conflict: PlacementConflict) {
    return answers.value[folderKey(conflict)];
  }

  function answer(conflict: PlacementConflict, value: KeepOrReplaceAnswer) {
    answers.value = { ...answers.value, [folderKey(conflict)]: value };
  }

  function forgetAnswers(skillName: string) {
    const about = new Set(
      relevant.value
        .filter((conflict) => conflict.skillName === skillName)
        .map(folderKey)
    );
    answers.value = Object.fromEntries(
      Object.entries(answers.value).filter(([key]) => !about.has(key))
    );
  }

  function answerAll(value: KeepOrReplaceAnswer) {
    answers.value = Object.fromEntries(
      replaceable.value.map((conflict) => [folderKey(conflict), value])
    );
  }

  return {
    look,
    relevant,
    replaceable,
    undecided: computed(() =>
      replaceable.value.filter((conflict) => !answerOf(conflict))
    ),
    replacing: computed(() =>
      replaceable.value.filter((conflict) => answerOf(conflict) === "replace")
    ),
    answerOf,
    answer,
    answerAll,
    forgetAnswers,
    lookAgain,
  };
}

export type ExistingFolders = ReturnType<typeof useExistingFolders>;
