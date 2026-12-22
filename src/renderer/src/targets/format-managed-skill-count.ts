import type { Target } from "../../../shared/loadout-bridge";

export function formatManagedSkillCount(count: number): string {
  return `${count} Managed Skill${count === 1 ? "" : "s"}`;
}

// Shows when an AI tool Loadout manages is behind on the Skills it should get.
export function formatActiveSkillCount({
  enabled,
  managedSkillCount,
  outstandingSkillCount,
}: Target): string {
  if (!enabled || !outstandingSkillCount)
    return formatManagedSkillCount(managedSkillCount);
  return `${managedSkillCount} of ${formatManagedSkillCount(managedSkillCount + outstandingSkillCount)}`;
}
