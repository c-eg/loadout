import type {
  ActiveTarget,
  LibrarySkill,
  Target,
  TargetReference,
} from "../../../shared/loadout-bridge";

export interface PlaceStatus {
  text: string;
  tone?: "edited" | "missing";
}

const conjunction = new Intl.ListFormat("en", { type: "conjunction" });

export function namesOf(targets: readonly TargetReference[]) {
  return conjunction.format(targets.map(({ name }) => name));
}

export function copyIn(
  skill: LibrarySkill,
  target: Pick<Target, "id">
): ActiveTarget["copy"] | undefined {
  return skill.activeTargets.find(({ id }) => id === target.id)?.copy;
}

// A copy deleted outside Loadout is on record, but the AI tool can't use it.
export function isOn(skill: LibrarySkill, target: Pick<Target, "id">) {
  const copy = copyIn(skill, target);
  return copy === "synced" || copy === "modified";
}

export function countOn(skills: LibrarySkill[], target: Pick<Target, "id">) {
  return skills.filter((skill) => isOn(skill, target)).length;
}

export function placesWith(
  skill: LibrarySkill,
  targets: Target[],
  copy: ActiveTarget["copy"]
) {
  return targets.filter((target) => copyIn(skill, target) === copy);
}

function shortly(targets: Target[]) {
  return targets.length > 2 ? `${targets.length} tools` : namesOf(targets);
}

// One short phrase at most. Anything that needs the user replaces the rest.
export function statusEverywhere(
  skill: LibrarySkill,
  targets: Target[]
): PlaceStatus {
  const edited = placesWith(skill, targets, "modified");
  if (edited.length)
    return { text: `Edited in ${shortly(edited)}`, tone: "edited" };
  const missing = placesWith(skill, targets, "missing");
  if (missing.length)
    return { text: `Deleted from ${shortly(missing)}`, tone: "missing" };
  const on = placesWith(skill, targets, "synced");
  if (!on.length) return { text: "Not in use" };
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
  if (copy === "missing")
    return { text: "Deleted outside Loadout", tone: "missing" };
  if (copy) return;
  if (hasOwnVersion) return { text: `${target.name} has its own` };
  const lender = enabledTargets.find(
    (other) =>
      other.alsoReadBy?.some(({ id }) => id === target.id) && isOn(skill, other)
  );
  return lender && { text: `Available through ${lender.name}` };
}
