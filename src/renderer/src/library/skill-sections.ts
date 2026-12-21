import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import type { PendingSkill } from "./skill-installs";
import { hasAvailableUpdate, hasDrift } from "./skill-status";

type Row = LibrarySkill | PendingSkill;
function skillOf(row: Row) {
  return "job" in row ? row.skill : row;
}

interface RepositorySection {
  key: string;
  label: string;
  skills: Row[];
  updates: number;
  attention: number;
}

export function repositorySections(skills: Row[], targetId: Target["id"] | "") {
  const sections = new Map<string, RepositorySection>();
  // Installing rows sort by name too, so they keep their position when they finish.
  for (const skill of skills.toSorted((a, b) =>
    skillOf(a).name < skillOf(b).name ? -1 : 1
  )) {
    const label = skillOf(skill).source.repository;
    const key = label.toLowerCase();
    let section = sections.get(key);
    if (!section) {
      section = { key, label, skills: [], updates: 0, attention: 0 };
      sections.set(key, section);
    }
    section.skills.push(skill);
    if ("job" in skill) continue;
    if (hasAvailableUpdate(skill)) section.updates++;
    if (hasDrift(skill, targetId)) section.attention++;
  }
  return [...sections.values()].toSorted((a, b) => a.key.localeCompare(b.key));
}
