import type { SkillChoice } from "../core/api";
import { isSameRepository } from "./source-location";

// Whether the user chose to have every Skill from this repository.
export function choiceCovers(
  choice: SkillChoice | undefined,
  repository: string
): boolean {
  if (choice?.kind !== "repositories") return choice?.kind === "every";
  return choice.repositories.some((chosen) =>
    isSameRepository(chosen, repository)
  );
}

// Until the user makes a choice, no repository is left out.
export function choiceAllows(
  choice: SkillChoice | undefined,
  repository: string
): boolean {
  return !choice || choiceCovers(choice, repository);
}
