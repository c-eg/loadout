import type { LoadoutBridge, Target } from "../../../shared/loadout-bridge";

export async function findTargetsWithUnmanagedSkill(
  bridge: LoadoutBridge,
  skillName: string,
  targets: Target[]
): Promise<Target[]> {
  const unmanagedSkills = await bridge.listUnmanagedSkills();
  return targets.filter((target) =>
    unmanagedSkills.some(
      (skill) => skill.name === skillName && skill.target.id === target.id
    )
  );
}
