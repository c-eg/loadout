import type {
  LinkedSource,
  SkillPreview,
  SkillSourceRef,
} from "../../../shared/loadout-bridge";

const fullCommitShaPattern = /^[0-9a-f]{40}$/i;
const shortCommitShaLength = 7;

export function describeSourceLocation({
  repository,
  path,
}: Pick<LinkedSource, "repository" | "path">): string {
  return path === "" ? repository : `the ${path} folder of ${repository}`;
}

export function refLabel({ name }: SkillSourceRef): string {
  return fullCommitShaPattern.test(name)
    ? name.slice(0, shortCommitShaLength)
    : name;
}

export function isNewToLibrary(skill: SkillPreview): boolean {
  return skill.libraryStatus.kind === "not-in-library";
}
