import type { LibrarySkill, Target } from "../../../shared/loadout-bridge";
import { hasAvailableUpdate, hasDrift } from "./skill-status";

export const groupingIcons = {
  Repository: "branch",
  "Source folder": "folder",
  "Target coverage": "targets",
  Status: "info",
  None: undefined,
} as const;
export type Grouping = keyof typeof groupingIcons;

interface Section {
  key: string;
  label: string;
  order: number;
  skills: LibrarySkill[];
  updates: number;
  attention: number;
}

export function skillSections(
  skills: LibrarySkill[],
  grouping: Grouping,
  targetId: Target["id"] | "",
  enabledTargets: Target[]
) {
  const enabled = new Set(enabledTargets.map((target) => target.id));
  const sections = new Map<string, Section>();

  function section(label: string, order = 0, key = label) {
    let current = sections.get(key);
    if (!current) {
      current = { key, label, order, skills: [], updates: 0, attention: 0 };
      sections.set(key, current);
    }
    return current;
  }

  function classify(skill: LibrarySkill, drift: boolean, update: boolean) {
    switch (grouping) {
      case "Repository":
      case "Source folder": {
        const { repository, path } = skill.source;
        const parent =
          grouping === "Source folder" ? path.split("/").slice(0, -1) : [];
        // GitHub repository identity ignores case, but folder paths do not.
        const label = [repository, ...parent].join("/");
        const key = [repository.toLowerCase(), ...parent].join("/");
        return section(label, 0, key);
      }
      case "Status":
        if (drift) return section("Needs attention", 0);
        if (update) return section("Updates available", 1);
        return section("No action needed", 2);
      case "Target coverage": {
        const active = skill.activeTargets.filter((target) =>
          enabled.has(target.id)
        ).length;
        if (!active) return section("No active Targets", 2);
        if (active === enabled.size) return section("All Targets", 0);
        return section("Some Targets", 1);
      }
      case "None":
        return section("Skills");
    }
  }

  for (const skill of skills) {
    const update = hasAvailableUpdate(skill);
    const drift = hasDrift(skill, targetId);
    const group = classify(skill, drift, update);
    group.skills.push(skill);
    if (update) group.updates++;
    if (drift) group.attention++;
  }
  return [...sections.values()].toSorted(
    (a, b) => a.order - b.order || a.key.localeCompare(b.key)
  );
}
