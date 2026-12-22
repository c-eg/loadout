import type { SkillChoice } from "../core/api";

export function sameRepository(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

// Whether the user wants every Skill from this repository in the Target.
export function choiceCovers(
  choice: SkillChoice | undefined,
  repository: string
): boolean {
  if (choice?.kind !== "repositories") return choice?.kind === "every";
  return choice.repositories.some((chosen) =>
    sameRepository(chosen, repository)
  );
}
