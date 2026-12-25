import type { Target } from "../api";
import type { SkillFolderPlacementMode } from "../skills/place-skill-folder";
import type { SkillFile } from "../sources/source-adapter";
import type { ManagedSkill } from "./library-manifest-file";
import type { PlacedCopy, PlannedCopy } from "./place-copies";

// One Skill as the Library is to have it, and where its files go.
export interface SkillChange {
  // How its files were placed goes on record by itself.
  skill: ManagedSkill;
  files: SkillFile[];
  // Absent if the Library's own copy stays as it is.
  libraryCopy?: "create" | "restore";
  copies: { target: Target; mode: SkillFolderPlacementMode }[];
}

// The Library's own copy, and every copy that follows it.
export function planCopies(
  { skill: { name: skillName }, files, libraryCopy, copies }: SkillChange,
  libraryFolder: string
): PlannedCopy[] {
  const inTargets = copies.map(({ target, mode }) => ({
    targetId: target.id,
    parentFolder: target.skillsFolder,
    skillName,
    files,
    mode,
  }));
  return libraryCopy
    ? [
        { parentFolder: libraryFolder, skillName, files, mode: libraryCopy },
        ...inTargets,
      ]
    : inTargets;
}

export function recordChange(
  { skill }: SkillChange,
  placed: PlacedCopy[]
): ManagedSkill {
  let recorded = skill;
  for (const { skillName, targetId, placement } of placed) {
    if (skillName !== skill.name) continue;
    const files = placement.placed;
    if (!targetId) recorded = { ...recorded, ...files };
    else {
      const others = recorded.placements.filter(
        (other) => other.targetId !== targetId
      );
      const { treeSha } = skill.source;
      recorded = {
        ...recorded,
        placements: [...others, { targetId, treeSha, ...files }],
      };
    }
  }
  return recorded;
}
