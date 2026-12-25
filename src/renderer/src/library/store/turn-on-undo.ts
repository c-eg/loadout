import type {
  LibrarySkill,
  Target,
  TargetReference,
} from "../../../../shared/loadout-bridge";
import { useToasts } from "../../toasts";

type TargetId = Target["id"];

export const undoToast = (targetId: TargetId) => `turned-on:${targetId}`;

// What each AI tool's Undo would still turn off.
export function useTurnOnUndo() {
  const { dismiss } = useToasts();
  const undoable = new Map<TargetId, Set<string>>();

  function forget(targetId: TargetId) {
    undoable.delete(targetId);
    dismiss(undoToast(targetId));
  }

  return {
    forget,
    remember(targetId: TargetId, skillNames: string[]) {
      undoable.set(targetId, new Set(skillNames));
    },
    // The user has asked for it, so it can't be asked for again.
    take(targetId: TargetId) {
      const skillNames = [...(undoable.get(targetId) ?? [])];
      undoable.delete(targetId);
      return skillNames;
    },
    // What the user has since decided about one Skill is no longer Undo's.
    keep({ name }: LibrarySkill, places: TargetReference[]) {
      for (const { id } of places) {
        const names = undoable.get(id);
        if (names?.delete(name) && !names.size) forget(id);
      }
    },
  };
}

export type TurnOnUndo = ReturnType<typeof useTurnOnUndo>;
