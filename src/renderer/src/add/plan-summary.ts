import type { PlacementConflict, Target } from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";
import { joinNames } from "../join-names";
import { namesOf } from "../library/skill-targets";

export interface Plan {
  picked: string[];
  needsFolder: string[];
  // Existing folders the user hasn't decided about, and those to delete.
  undecided: PlacementConflict[];
  replacing: PlacementConflict[];
  enabled: Target[];
  ticked: Target[];
  // The ticked AI tools that get at least one of the Skills.
  receiving: Target[];
}

// Long lists would make the footer cover what they're about.
function nameSkills(names: string[]) {
  return names.length > 2
    ? countLabel(names.length, "Skill")
    : joinNames(names);
}

function describeFolders(conflicts: PlacementConflict[]) {
  if (conflicts.length > 2) {
    return `${conflicts.length} existing folders`;
  }

  const [first] = conflicts;

  if (
    first &&
    conflicts.every(({ skillName }) => skillName === first.skillName)
  ) {
    return `the existing ${first.skillName} in ${namesOf(conflicts.map(({ target }) => target))}`;
  }

  return joinNames(
    conflicts.map(
      ({ skillName, target }) => `the existing ${skillName} in ${target.name}`
    )
  );
}

function capitalise(text: string) {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function describeLibraryOnly({ picked, ticked }: Plan) {
  const goes = picked.length === 1 ? "It goes" : "They go";

  if (!ticked.length) {
    return `${goes} in your Library only.`;
  }

  const keep =
    ticked.length === 1 ? "keeps what it has" : "keep what they have";

  return `${goes} in your Library only, because ${namesOf(ticked)} ${keep}.`;
}

// What the user still has to decide or, once they have, anything Add would do
// that their ticks don't already say.
export function summarise(plan: Plan): string {
  const { picked, needsFolder, undecided, replacing, enabled, receiving } =
    plan;

  if (!picked.length) {
    return "";
  }

  if (needsFolder.length) {
    return `First choose which folder to use for ${nameSkills(needsFolder)}.`;
  }

  if (undecided.length) {
    return `First choose what happens to ${describeFolders(undecided)}.`;
  }

  if (replacing.length) {
    return `${capitalise(describeFolders(replacing))} will be deleted for good.`;
  }

  // Without any AI tools to tick, the page says it already.
  return receiving.length || !enabled.length ? "" : describeLibraryOnly(plan);
}

export function labelAdd({ picked, replacing }: Plan): string {
  if (!picked.length) {
    return "Add Skills";
  }

  const add = `Add ${countLabel(picked.length, "Skill")}`;

  return replacing.length
    ? `${add} and replace ${countLabel(replacing.length, "folder")}`
    : add;
}
