import type { LibrarySkill } from "../../../../shared/loadout-bridge";
import type { PendingSkill } from "../skill-installs";

type Row = LibrarySkill | PendingSkill;

export function skillOf(row: Row) {
  return "job" in row ? row.skill : row;
}

// However it is spelled, it is one repository.
export function repositoryKey(row: Row) {
  return skillOf(row).source.repository.toLowerCase();
}

interface RepositorySection<Entry extends Row> {
  key: string;
  label: string;
  skills: Entry[];
}

export function repositorySections<Entry extends Row>(
  skills: Entry[]
): Array<RepositorySection<Entry>> {
  const sections = new Map<string, RepositorySection<Entry>>();

  // Installing rows sort by name too, so they keep their position when they finish.
  for (const skill of skills.toSorted((a, b) =>
    skillOf(a).name < skillOf(b).name ? -1 : 1
  )) {
    const label = skillOf(skill).source.repository;
    const key = repositoryKey(skill);
    const section = sections.get(key) ?? { key, label, skills: [] };
    section.skills.push(skill);
    sections.set(key, section);
  }

  return [...sections.values()].toSorted((a, b) => a.key.localeCompare(b.key));
}
