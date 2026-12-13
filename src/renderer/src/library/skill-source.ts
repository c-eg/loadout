import type {
  SkillSource,
  SkillSourceRef,
} from "../../../shared/loadout-bridge";

const fullCommitShaPattern = /^[0-9a-f]{40}$/i;
const shortCommitShaLength = 7;

export function sourceLocation({
  repository,
  path,
}: Pick<SkillSource, "repository" | "path">): string {
  return path === "" ? repository : `${repository}/${path}`;
}

export function refName({ name }: SkillSourceRef): string {
  return fullCommitShaPattern.test(name)
    ? name.slice(0, shortCommitShaLength)
    : name;
}
