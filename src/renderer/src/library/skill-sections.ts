import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import { hasAvailableUpdate, hasDrift } from "./skill-status";

interface RepositorySection {
  key: string;
  label: string;
  skills: LibrarySkill[];
  updates: number;
  attention: number;
}

export function repositorySections(
  skills: LibrarySkill[],
  targetId: Target["id"] | ""
) {
  const sections = new Map<string, RepositorySection>();
  for (const skill of skills) {
    const label = skill.source.repository;
    const key = label.toLowerCase();
    let section = sections.get(key);
    if (!section) {
      section = { key, label, skills: [], updates: 0, attention: 0 };
      sections.set(key, section);
    }
    section.skills.push(skill);
    if (hasAvailableUpdate(skill)) section.updates++;
    if (hasDrift(skill, targetId)) section.attention++;
  }
  return [...sections.values()].toSorted((a, b) => a.key.localeCompare(b.key));
}
