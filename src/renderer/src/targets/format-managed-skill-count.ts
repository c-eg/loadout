import type { Target } from "../../../shared/loadout-bridge";

export function formatManagedSkillCount(count: number): string {
  return `${count} Managed Skill${count === 1 ? "" : "s"}`;
}

// Mentions the rest of the Library only where the user can turn it on.
export function formatActiveSkillCount({
  enabled,
  managedSkillCount,
  inactiveSkillCount,
}: Target): string {
  if (!enabled || !inactiveSkillCount)
    return formatManagedSkillCount(managedSkillCount);
  return `${managedSkillCount} of ${formatManagedSkillCount(managedSkillCount + inactiveSkillCount)}`;
}
