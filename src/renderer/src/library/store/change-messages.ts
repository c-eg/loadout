import type {
  LibrarySkill,
  SkillTargetsOutcome,
  Target,
  TargetCleanup,
  TargetReference,
} from "../../../../shared/loadout-bridge";
import { countLabel } from "../../count-label";
import { joinNames } from "../../join-names";
import { namesOf } from "../skill-places";
import type { OwnVersion } from "./follow-ups";

// What Loadout says once a change is made.

function nameOrCount(skillNames: string[]) {
  return skillNames.length === 1
    ? skillNames[0]!
    : countLabel(skillNames.length, "Skill");
}

export function describeAdded(skills: LibrarySkill[]) {
  return `Added ${nameOrCount(skills.map(({ name }) => name))} to your Library.`;
}

export function describeEditedCopiesStaying(places: TargetReference[]) {
  return places.length === 1
    ? `The modified copy in ${namesOf(places)} stays where it is.`
    : `The modified copies in ${namesOf(places)} stay where they are.`;
}

// What stays when Loadout deletes the copies it put in an AI tool.
export function describeStaying(modifiedThere: boolean) {
  return modifiedThere
    ? "Modified copies stay, and so does everything in your Library."
    : "Everything in your Library stays.";
}

export function describeRemoved(skill: LibrarySkill, kept: TargetReference[]) {
  const removed = `Removed ${skill.name} from your Library.`;
  return kept.length
    ? `${removed} ${describeEditedCopiesStaying(kept)}`
    : removed;
}

export function describeUpdated(skillNames: string[], kept: TargetReference[]) {
  const updated = `Updated ${nameOrCount(skillNames)}.`;
  if (!kept.length) return updated;
  const copies = kept.length === 1 ? "copy" : "copies";
  return `${updated} Loadout no longer updates the ${copies} in ${namesOf(kept)}.`;
}

// Nothing if there was no modified copy left to keep or replace.
export function describeResolved(
  skill: LibrarySkill,
  kept: TargetReference[],
  replaced: TargetReference[]
) {
  const sentences = [];
  const copies = kept.length === 1 ? "copy" : "copies";
  if (kept.length)
    sentences.push(
      `Kept the modified ${copies} of ${skill.name} in ${namesOf(kept)}. Loadout no longer updates ${kept.length === 1 ? "that" : "those"} ${copies}.`
    );
  if (replaced.length)
    sentences.push(
      `Replaced ${skill.name} in ${namesOf(replaced)} with the version in your Library.`
    );
  return sentences.join(" ");
}

export function describeStillOn(
  skill: LibrarySkill,
  places: TargetReference[]
) {
  return `${skill.name} is still on in ${namesOf(places)} because it was modified there.`;
}

// Why turning a Skill on left some AI tools as they were.
export function describeNotTurnedOn(
  skill: LibrarySkill,
  leftAlone: SkillTargetsOutcome["leftAlone"]
) {
  const own = leftAlone
    .filter(({ kind }) => kind === "unmanaged-skill")
    .map(({ target }) => target);
  const sentences = leftAlone.flatMap((conflict) =>
    conflict.kind === "blocked" ? [conflict.explanation] : []
  );
  if (own.length)
    sentences.unshift(
      `${namesOf(own)} already ${own.length === 1 ? "has its" : "have their"} own ${skill.name}, so Loadout left it alone.`
    );
  return sentences.join(" ");
}

export function describeTurnedOff(
  target: Target,
  skillNames: string[],
  kept: string[]
) {
  const off = skillNames.filter((name) => !kept.includes(name));
  const sentences = [];
  if (off.length)
    sentences.push(`Turned off ${nameOrCount(off)} in ${target.name}.`);
  if (kept.length)
    sentences.push(
      `${joinNames(kept)} ${kept.length === 1 ? "is still on because it was" : "are still on because they were"} modified there.`
    );
  return sentences.join(" ");
}

export function describeLeftAlone(target: TargetReference, count: number) {
  return `${target.name} already had its own version of ${countLabel(count, "Skill")}, so Loadout left ${count === 1 ? "it" : "them"} alone.`;
}

export function describeChangedSince(target: Target, changed: OwnVersion[]) {
  const names = joinNames(changed.map(({ skillName }) => skillName));
  const versions = changed.length === 1 ? "version" : "versions";
  return `${names} changed since you chose, so Loadout left ${target.name}’s own ${versions} alone. Choose again.`;
}

export function describeCleanup({
  target,
  removedSkills,
  keptModifiedCopies: kept,
}: TargetCleanup) {
  const deleted = removedSkills.length
    ? ` and deleted ${countLabel(removedSkills.length, "Skill")} there`
    : "";
  const stopped = `Loadout stopped managing Skills for ${target.name}${deleted}.`;
  if (!kept.length) return stopped;
  const [were, them] = kept.length === 1 ? ["was", "it"] : ["were", "them"];
  return `${stopped} ${joinNames(kept)} ${were} modified there, so Loadout left ${them} in place.`;
}
