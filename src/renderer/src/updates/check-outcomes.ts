import type {
  CompletedUpdateCheck,
  LibrarySkill,
  UpdateCheckInterruption,
} from "../../../shared/loadout-bridge";
import { sameRevision } from "../../../shared/source-location";
import { hasAvailableUpdate } from "../library/skill-status";

type CheckedSkills = CompletedUpdateCheck["skills"];

// A user can remove, replace or update a Skill before closing a dialog. Keep
// automatic changes, but only advertise updates and failures that remain.
export function matchingSkills(skills: LibrarySkill[], checked: CheckedSkills) {
  const sources = new Map(checked.map(({ name, source }) => [name, source]));

  return skills.filter(({ name, source }) => {
    const previous = sources.get(name);

    return previous && sameRevision(previous, source);
  });
}

function failedSkills(checked: CheckedSkills) {
  return checked.filter((skill) => skill.unavailableReason !== undefined);
}

// What a check found that is still true of the Library.
export function currentOutcomes(
  skills: LibrarySkill[],
  result: CompletedUpdateCheck | UpdateCheckInterruption,
  failed: CheckedSkills = failedSkills(result.skills)
) {
  const current = matchingSkills(skills, result.skills);
  const affected = matchingSkills(current, failed).filter(
    ({ update }) => update?.kind === "unavailable"
  );

  return {
    affected,
    available: Math.min(
      result.available,
      current.filter(hasAvailableUpdate).length
    ),
    unavailable: affected.length,
  };
}
