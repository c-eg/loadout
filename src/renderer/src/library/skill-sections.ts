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

export function repositorySections(
  skills: Row[],
  targetId: Target["id"] | "",
  arrivals: ReadonlyMap<string, number>
) {
  const sections = new Map<string, RepositorySection>();
  const rank = (row: Row) => arrivals.get(skillOf(row).name) ?? -1;
  for (const skill of skills.toSorted((a, b) => rank(a) - rank(b))) {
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
  // Existing repositories stay alphabetical. Append new groups in queue order.
  return [...sections.values()].toSorted(
    (a, b) =>
      rank(a.skills[0]!) - rank(b.skills[0]!) || a.key.localeCompare(b.key)
  );
}
