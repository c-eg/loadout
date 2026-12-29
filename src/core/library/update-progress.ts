import { sameRevision } from "../../shared/source-location";
import type { CompletedUpdateCheck } from "../api";
import type { ManagedSkill } from "./library-manifest-file";
import type { CheckedSkill, SkillProgress } from "./update-history-file";

// How far a check has got, by Skill. A later one can carry on from it.
export type CheckProgress = Map<string, SkillProgress>;

// A Skill that was removed and added again is another one, even at the same
// revision. Its Source may have changed before that.
export function isSameInstall(
  known: Pick<CheckedSkill, "source" | "installation">,
  skill: ManagedSkill
): boolean {
  return (
    known.installation === skill.installation &&
    sameRevision(known.source, skill.source)
  );
}

export function outcomes(
  skills: ManagedSkill[],
  progress: CheckProgress
): Omit<CompletedUpdateCheck, "kind"> {
  let available = 0;
  let applied = 0;
  let unavailable = 0;
  const attempts = skills.map(({ name, source }) => {
    const entry = progress.get(name);

    if (entry?.kind === "available" || entry?.kind === "pending") {
      available++;
    }

    if (entry?.kind === "applied") {
      applied++;
    }

    if (entry?.kind === "unavailable") {
      unavailable++;
    }

    return {
      name,
      source,
      ...(entry?.kind === "available" && {
        availableCommitSha: entry.commitSha,
      }),
      unavailableReason:
        entry?.kind === "unavailable" ? entry.reason : undefined,
    };
  });

  return {
    checked: progress.size - unavailable,
    available,
    unavailable,
    applied,
    skills: attempts,
  };
}

// Finding every Source unavailable is no better than not finishing.
export function reachedAny({
  checked,
}: Pick<CompletedUpdateCheck, "checked">): boolean {
  return checked > 0;
}

export function newestRevisions(progress: CheckProgress): CheckedSkill[] {
  return [...progress.values()].flatMap((entry) => {
    const { name, source, installation } = entry;

    if (entry.kind === "unavailable") {
      return [];
    }

    // An update nobody has applied yet is newer than what is installed.
    const { commitSha, treeSha } = "commitSha" in entry ? entry : source;

    return [{ name, installation, source: { ...source, commitSha, treeSha } }];
  });
}
