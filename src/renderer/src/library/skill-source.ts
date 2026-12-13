import type { SkillPreview } from "../../../shared/loadout-bridge";

export function isNewToLibrary(skill: SkillPreview): boolean {
  return skill.libraryStatus.kind === "not-in-library";
}
