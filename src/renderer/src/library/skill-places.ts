import type {
  ActiveTarget,
  LibrarySkill,
  Target,
  TargetReference,
} from "../../../shared/loadout-bridge";
import { joinNames } from "../join-names";

export interface PlaceStatus {
  text: string;
  tone?: "edited";
}

export function namesOf(targets: readonly TargetReference[]) {
  return joinNames(targets.map(({ name }) => name));
}

export function copyIn(
  skill: LibrarySkill,
  target: Pick<Target, "id">
): ActiveTarget["copy"] | undefined {
  return skill.activeTargets.find(({ id }) => id === target.id)?.copy;
}

// A copy deleted outside Loadout is still on record, but it's simply off. The
// AI tool can't use it, and turning it on puts it back.
export function isOn(skill: LibrarySkill, target: Pick<Target, "id">) {
  const copy = copyIn(skill, target);
  return copy === "synced" || copy === "modified";
}

export function countOn(skills: LibrarySkill[], target: Pick<Target, "id">) {
  return skills.filter((skill) => isOn(skill, target)).length;
}

// Loadout can't tell for an AI tool it isn't checking, so that counts too.
export function isInUse(skill: LibrarySkill) {
  return skill.activeTargets.some(({ copy }) => copy !== "missing");
}

export function placesWith(
  skill: LibrarySkill,
  targets: Target[],
  copy: ActiveTarget["copy"]
) {
  return targets.filter((target) => copyIn(skill, target) === copy);
}

export function editedIn(skill: LibrarySkill, targets: Target[]) {
  return placesWith(skill, targets, "modified");
}

export interface SkillEdits {
  skill: LibrarySkill;
  targets: TargetReference[];
}

export function editsAmong(
  skills: LibrarySkill[],
  targets: Target[]
): SkillEdits[] {
  return skills
    .map((skill) => ({ skill, targets: editedIn(skill, targets) }))
    .filter((edits) => edits.targets.length);
}

// Which other AI tools on this computer can use a lender's copy, from a folder
// they share. That includes ones Loadout doesn't manage.
export function describeSharing(lenders: Target[], targets: Target[]) {
  return lenders.flatMap((lender) => {
    const readers = targets.filter(
      ({ id, detected }) =>
        detected &&
        lender.alsoReadBy?.some((reader) => reader.id === id) &&
        !lenders.some((other) => other.id === id)
    );
    return readers.length
      ? [
          {
            lender,
            text: `${namesOf(readers)} can already use ${lender.name}’s copy.`,
          },
        ]
      : [];
  });
}

function shortly(targets: TargetReference[]) {
  return targets.length > 2 ? `${targets.length} tools` : namesOf(targets);
}

// One short phrase at most. Anything that needs the user replaces the rest.
export function statusEverywhere(
  skill: LibrarySkill,
  targets: Target[]
): PlaceStatus {
  const edited = editedIn(skill, targets);
  if (edited.length)
    return { text: `Edited in ${shortly(edited)}`, tone: "edited" };
  const on = placesWith(skill, targets, "synced");
  if (!on.length) {
    const unchecked = skill.activeTargets.filter(
      ({ copy }) => copy === "not-checked"
    );
    return {
      text: unchecked.length
        ? `Not checked in ${shortly(unchecked)}`
        : "Not in use",
    };
  }
  const everywhere = on.length === targets.length && targets.length > 1;
  return { text: everywhere ? "All tools" : shortly(on) };
}

export function statusIn(
  skill: LibrarySkill,
  target: Target,
  enabledTargets: Target[],
  hasOwnVersion: boolean
): PlaceStatus | undefined {
  const copy = copyIn(skill, target);
  if (copy === "modified")
    return { text: "Edited outside Loadout", tone: "edited" };
  if (isOn(skill, target)) return;
  if (hasOwnVersion) return { text: `${target.name} has its own` };
  const lender = enabledTargets.find(
    (other) =>
      other.alsoReadBy?.some(({ id }) => id === target.id) && isOn(skill, other)
  );
  return lender && { text: `Available through ${lender.name}` };
}
