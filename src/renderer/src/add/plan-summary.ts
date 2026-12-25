import type { PlacementConflict, Target } from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";
import { joinNames } from "../join-names";
import { namesOf } from "../library/skill-places";

export interface Plan {
  // The names of the Skills to add.
  picked: string[];
  needsFolder: string[];
  // Existing folders the user hasn't decided about, and those to delete.
  undecided: PlacementConflict[];
  replacing: PlacementConflict[];
  enabled: Target[];
  ticked: Target[];
  // The ticked AI tools that get at least one of the Skills.
  receiving: Target[];
  // The Skills each ticked AI tool goes without, to keep a folder it has.
  keptOut: ReadonlyMap<Target, string[]>;
}

// Long lists would make the footer cover what they're about.
function nameSkills(names: string[]) {
  return names.length > 2
    ? countLabel(names.length, "Skill")
    : joinNames(names);
}

function describeFolders(some: PlacementConflict[]) {
  if (some.length > 2) return `${some.length} existing folders`;
  const [first] = some;
  if (some.every(({ skillName }) => skillName === first!.skillName))
    return `the existing ${first!.skillName} in ${namesOf(some.map(({ target }) => target))}`;
  return joinNames(
    some.map(
      ({ skillName, target }) => `the existing ${skillName} in ${target.name}`
    )
  );
}

function capitalise(text: string) {
  return `${text[0]!.toUpperCase()}${text.slice(1)}`;
}

function describeLibraryOnly({ picked, ticked }: Plan) {
  const goes = picked.length === 1 ? "It goes" : "They go";
  if (!ticked.length) return `${goes} in your Library only.`;
  const keep =
    ticked.length === 1 ? "keeps what it has" : "keep what they have";
  return `${goes} in your Library only, because ${namesOf(ticked)} ${keep}.`;
}

function describeExceptions({ receiving, keptOut }: Plan) {
  const partly = receiving.filter((target) => keptOut.get(target)!.length);
  if (!partly.length) return "";
  if (partly.length > 2) return ", except where an existing folder stays";
  const exceptions = partly.map((target) => {
    const skills = nameSkills(keptOut.get(target)!);
    return receiving.length > 1 ? `${skills} in ${target.name}` : skills;
  });
  return `, except ${joinNames(exceptions)}`;
}

function describeReceiving(plan: Plan) {
  const { picked, receiving, enabled } = plan;
  const [theyll, them] =
    picked.length === 1 ? ["It’ll", "it"] : ["They’ll", "them"];
  const on = `${theyll} be on in ${namesOf(receiving)}${describeExceptions(plan)}.`;
  const rest = enabled.filter((target) => !receiving.includes(target));
  return rest.length ? `${on} ${namesOf(rest)} won’t get ${them}.` : on;
}

// What the user still has to decide or, once they have, what Add would do.
export function summarise(plan: Plan): string {
  const { picked, needsFolder, undecided, replacing, receiving } = plan;
  if (!picked.length) return "";
  if (needsFolder.length)
    return `First choose which folder to use for ${nameSkills(needsFolder)}.`;
  if (undecided.length)
    return `First choose what happens to ${describeFolders(undecided)}.`;
  if (replacing.length)
    return `${capitalise(describeFolders(replacing))} will be deleted for good.`;
  return receiving.length ? describeReceiving(plan) : describeLibraryOnly(plan);
}

export function labelAdd({ picked, replacing }: Plan): string {
  if (!picked.length) return "Add Skills";
  const add = `Add ${countLabel(picked.length, "Skill")}`;
  return replacing.length
    ? `${add} and replace ${countLabel(replacing.length, "folder")}`
    : add;
}
