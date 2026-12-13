import type {
  LinkedSource,
  SkillPreview,
} from "../../../shared/loadout-bridge";

export function describeSourceLocation({
  repository,
  path,
}: Pick<LinkedSource, "repository" | "path">): string {
  return path === "" ? repository : `the ${path} folder of ${repository}`;
}

export function isNewToLibrary(skill: SkillPreview): boolean {
  return skill.libraryStatus.kind === "not-in-library";
}
