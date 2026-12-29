import type {
  ActiveTarget,
  LibraryOverview,
  LibrarySkill,
  Target,
  TargetReference,
  UnmanagedSkill,
} from "../../../shared/loadout-bridge";
import { joinNames } from "../join-names";

export interface StatusLabel {
  text: string;
  tone?: "modified";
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

export function namesOn(skills: LibrarySkill[], target: Pick<Target, "id">) {
  return skills.filter((skill) => isOn(skill, target)).map(({ name }) => name);
}

export function countOn(skills: LibrarySkill[], target: Pick<Target, "id">) {
  return namesOn(skills, target).length;
}

// Loadout can't tell for an AI tool it isn't checking, so that counts too.
export function isInUse(skill: LibrarySkill) {
  return skill.activeTargets.some(({ copy }) => copy !== "missing");
}

export function targetsWith(
  skill: LibrarySkill,
  targets: Target[],
  copy: ActiveTarget["copy"]
) {
  return targets.filter((target) => copyIn(skill, target) === copy);
}

/** Only copies in AI tools that Loadout checks can be marked Modified. */
export function modifiedIn(skill: LibrarySkill) {
  return skill.activeTargets.filter(({ copy }) => copy === "modified");
}

export function isModified(skill: LibrarySkill) {
  return modifiedIn(skill).length > 0;
}

/** Whether Loadout was unable to check this Skill or the entire AI tool. */
export function isUnseen(
  { unseen = [] }: LibraryOverview,
  skillName: string,
  { id }: Pick<Target, "id">
) {
  return unseen.some(
    (entry) =>
      entry.targetId === id &&
      (entry.skillName === undefined || entry.skillName === skillName)
  );
}

// Whether the user still has to choose between a Skill and the one of that name
// the AI tool has. Until Loadout can look there again, they may.
export function mayHaveOwnVersion(
  overview: LibraryOverview,
  skillName: string,
  target: Pick<Target, "id">
) {
  const skill = overview.skills.find(({ name }) => name === skillName);

  return (
    !!skill &&
    !isOn(skill, target) &&
    (isUnseen(overview, skillName, target) ||
      !!ownVersionIn(overview.unmanagedSkills, skillName, target))
  );
}

/** Uses the destination name when the folder has a different spelling on disk. */
export function ownVersionIn(
  unmanagedSkills: UnmanagedSkill[],
  skillName: string,
  { id }: Pick<Target, "id">
) {
  return unmanagedSkills.find(
    ({ name, placementName = name, target }) =>
      placementName === skillName && target.id === id
  );
}

// The other AI tools on this computer that can use a lender's copies, from a
// folder they share. That includes ones Loadout doesn't manage.
function readersOf(lender: Target, targets: Target[]) {
  return targets.filter(
    ({ id, detected }) =>
      detected && lender.alsoReadBy?.some((reader) => reader.id === id)
  );
}

function lendersTo(target: Target, targets: Target[]) {
  return targets.filter((lender) => readersOf(lender, [target]).length);
}

export function describeSharing(lenders: Target[], targets: Target[]) {
  return lenders.flatMap((lender) => {
    const readers = readersOf(lender, targets).filter(
      ({ id }) => !lenders.some((other) => other.id === id)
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

export function describeFolderSharing(
  target: Target,
  enabledTargets: Target[],
  targets: Target[]
) {
  const readers = readersOf(target, targets);

  if (readers.length) {
    return `${namesOf(readers)} can use these too.`;
  }

  const [lender] = lendersTo(target, enabledTargets);

  return lender
    ? `${target.name} can also use the Skills you turn on for ${lender.name}.`
    : "";
}

function shortly(targets: TargetReference[]) {
  return targets.length > 2 ? `${targets.length} tools` : namesOf(targets);
}

/** Prioritises Modified copies over the list of AI tools using the Skill. */
export function statusEverywhere(
  skill: LibrarySkill,
  targets: Target[]
): StatusLabel {
  const modified = modifiedIn(skill);

  if (modified.length) {
    return { text: `Modified in ${shortly(modified)}`, tone: "modified" };
  }

  const on = targetsWith(skill, targets, "synced");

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
): StatusLabel | undefined {
  const copy = copyIn(skill, target);

  if (copy === "modified") {
    return { text: "Modified outside Loadout", tone: "modified" };
  }

  if (isOn(skill, target)) {
    return;
  }

  if (hasOwnVersion) {
    return { text: "Has its own version" };
  }

  const lender = lendersTo(target, enabledTargets).find((other) =>
    isOn(skill, other)
  );

  return lender && { text: `Available through ${lender.name}` };
}
