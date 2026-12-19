import type { SkillPreview } from "../../../shared/loadout-bridge";

export function isNewToLibrary(skill: SkillPreview): boolean {
  return skill.libraryStatus.kind === "not-in-library";
}

export function isSkillSelected(
  skill: SkillPreview,
  folderChoices: ReadonlyMap<string, string | null>
): boolean {
  return folderChoices.get(skill.name) === skill.source.path;
}
