import type {
  TargetReference,
  TurnedOnSkills,
} from "../../../shared/loadout-bridge";
import { countLabel } from "../count-label";

const conjunction = new Intl.ListFormat("en", { type: "conjunction" });

// Skills whose own version in the AI tool the user can choose to replace.
export function replaceableSkills({ leftAlone }: TurnedOnSkills): string[] {
  return leftAlone
    .filter(({ kind }) => kind === "unmanaged-skill")
    .map(({ skillName }) => skillName);
}

// Undefined when nothing was turned on and nothing needs explaining.
export function describeTurnedOnSkills(
  { turnedOn, leftAlone }: TurnedOnSkills,
  target: TargetReference
): { kind: "success" | "warning"; message: string } | undefined {
  const blocked = leftAlone.flatMap((conflict) =>
    conflict.kind === "blocked" ? [conflict] : []
  );
  const sentences: string[] = [];
  if (turnedOn.length) {
    const skills =
      turnedOn.length === 1
        ? turnedOn[0]
        : countLabel(turnedOn.length, "Skill");
    sentences.push(`Turned on ${skills} in ${target.name}.`);
  }
  if (blocked.length === 1) sentences.push(blocked[0]!.explanation);
  else if (blocked.length) {
    const names = conjunction.format(blocked.map((skill) => skill.skillName));
    sentences.push(
      `Loadout couldn't turn on ${names} because something else in the ${target.name} Skills Folder already uses those names.`
    );
  }
  if (!sentences.length) return;
  return {
    kind: blocked.length ? "warning" : "success",
    message: sentences.join(" "),
  };
}
