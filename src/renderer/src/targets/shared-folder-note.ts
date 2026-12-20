import { useId } from "vue";
import type { Target } from "../../../shared/loadout-bridge";

// Each expanded Skill and the install preview can show the same AI tool.
export function useSharedFolderNoteId() {
  const prefix = useId();
  return (target: Target) =>
    target.sharedSkillsNote ? prefix + target.id : undefined;
}
