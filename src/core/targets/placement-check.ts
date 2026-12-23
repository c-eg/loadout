import { lstat } from "node:fs/promises";
import { join } from "node:path";
import type {
  FolderVersion,
  PlacementConflict,
  PlacementObstacle,
  Target,
} from "../api";
import {
  isSkillFolder,
  skillFolderVersion,
  type SkillFolderPlacementMode,
} from "../skills/skill-folder";
import { isToolOwnedFolder } from "./built-in-target-presets";

// Looks at a link itself rather than what it leads to.
export async function findEntry(
  path: string
): Promise<"file" | "folder" | "link" | undefined> {
  try {
    const entry = await lstat(path);
    if (entry.isSymbolicLink()) return "link";
    return entry.isDirectory() ? "folder" : "file";
  } catch {
    return undefined;
  }
}

// Finds what is in the way of a new copy of a Skill. Only an Unmanaged Skill
// can be replaced, and only if the user chooses to. That includes a folder link
// to a Skill, because replacing it leaves the linked files alone. Any other
// link is in the way like an ordinary folder. Asks the filesystem about the
// exact placement path, because case sensitivity can vary by volume even on the
// same computer.
export async function findObstacle(
  target: Target,
  skillName: string
): Promise<PlacementObstacle | undefined> {
  if (isToolOwnedFolder(target.id, skillName)) {
    return {
      kind: "blocked",
      explanation: `${target.name} keeps its own ${skillName} folder in its Skills Folder, so Loadout can't place a Skill named ${skillName} there.`,
    };
  }
  const folder = join(target.skillsFolder, skillName);
  const entry = await findEntry(folder);
  if (!entry) {
    return undefined;
  }
  if (!(await isSkillFolder(folder))) {
    return {
      kind: "blocked",
      explanation: `${target.name} already has a ${entry} named ${skillName} that isn't a Skill, and Loadout won't overwrite it. Move or rename that ${entry}, then try again.`,
    };
  }
  return { kind: "unmanaged-skill" };
}

export async function findConflict(
  target: Target,
  skillName: string
): Promise<PlacementConflict | undefined> {
  const obstacle = await findObstacle(target, skillName);
  if (!obstacle) return undefined;
  const conflict = { skillName, target: { id: target.id, name: target.name } };
  if (obstacle.kind === "blocked") return { ...obstacle, ...conflict };
  const folder = join(target.skillsFolder, skillName);
  // Without one, nobody could tell later whether it is still what they saw.
  const version = await skillFolderVersion(folder).catch(() => undefined);
  if (version === undefined)
    return {
      kind: "blocked",
      explanation: `${target.name} already has a folder named ${skillName}, and Loadout can't read everything in it, so it won't overwrite it. Move or rename that folder, then try again.`,
      ...conflict,
    };
  return { kind: "unmanaged-skill", version, ...conflict };
}

// Replaces an Unmanaged Skill only as the user saw it when they agreed.
export function replaceAgreedFolder(
  { target, skillName }: Pick<PlacementConflict, "target" | "skillName">,
  version: FolderVersion
): SkillFolderPlacementMode {
  return {
    async verifyDisplaced(folder) {
      if ((await skillFolderVersion(folder).catch(() => "")) !== version)
        throw changedSinceAgreed(target, skillName);
    },
  };
}

export function changedSinceAgreed(
  { name }: Pick<Target, "name">,
  skillName: string
): Error {
  return new Error(
    `${name}'s folder named ${skillName} changed after you chose to replace it. Check that folder and try again.`
  );
}
