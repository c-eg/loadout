import type { LoadoutBridge, Target } from "../../../shared/loadout-bridge";

export interface UnmanagedCollision {
  skillName: string;
  target: Target;
}

export async function findUnmanagedCollisions(
  bridge: LoadoutBridge,
  skillNames: string[],
  targets: Target[]
): Promise<UnmanagedCollision[]> {
  const unmanagedSkills = await bridge.listUnmanagedSkills();
  return skillNames.flatMap((skillName) =>
    targets
      .filter((target) =>
        unmanagedSkills.some(
          (skill) => skill.name === skillName && skill.target.id === target.id
        )
      )
      .map((target) => ({ skillName, target }))
  );
}
