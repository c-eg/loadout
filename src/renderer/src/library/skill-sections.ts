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
  skills: LibrarySkill[];
  updates: number;
  attention: number;
}

const statusOrder = [
  "Needs attention",
  "Updates available",
  "No action needed",
];
const coverageOrder = ["All Targets", "Some Targets", "No active Targets"];

export function skillSections(
  skills: LibrarySkill[],
  grouping: Grouping,
  targetId: Target["id"] | "",
  enabledTargets: Target[]
) {
  const enabled = new Set(enabledTargets.map((target) => target.id));
  const sections = new Map<string, Section>();
  for (const skill of skills) {
    const update = hasAvailableUpdate(skill);
    const drift = hasDrift(skill, targetId);
    const { repository, path } = skill.source;
    let label: string;
    switch (grouping) {
      case "Repository":
        label = repository;
        break;
      case "Source folder":
        label = [repository, ...path.split("/").slice(0, -1)].join("/");
        break;
      case "Status":
        label = drift
          ? "Needs attention"
          : update
            ? "Updates available"
            : "No action needed";
        break;
      case "Target coverage": {
        const active = skill.activeTargets.filter((target) =>
          enabled.has(target.id)
        ).length;
        label = !active
          ? "No active Targets"
          : active === enabled.size
            ? "All Targets"
            : "Some Targets";
        break;
      }
      case "None":
        label = "Skills";
    }
    // GitHub repository identity ignores case, but folder paths do not.
    const key =
      grouping === "Repository" || grouping === "Source folder"
        ? repository.toLowerCase() + label.slice(repository.length)
        : label;
    let section = sections.get(key);
    if (!section) {
      section = { key, label, skills: [], updates: 0, attention: 0 };
      sections.set(key, section);
    }
    section.skills.push(skill);
    if (update) section.updates++;
    if (drift) section.attention++;
  }
  const order =
    grouping === "Status"
      ? statusOrder
      : grouping === "Target coverage"
        ? coverageOrder
        : undefined;
  return [...sections.values()].toSorted((a, b) =>
    order
      ? order.indexOf(a.key) - order.indexOf(b.key)
      : a.key.localeCompare(b.key)
  );
}
