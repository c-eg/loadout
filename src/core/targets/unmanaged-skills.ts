import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Target, UnmanagedSkill } from "../api";
import {
  isPlacedIn,
  type LibraryManifest,
} from "../library/library-manifest-file";
import { findObstacle } from "./placement-check";

async function listFolderEntryNames(folder: string): Promise<string[]> {
  try {
    return await readdir(folder);
  } catch {
    return [];
  }
}

function managedSkillNamesIn(
  target: Target,
  manifest: LibraryManifest
): Set<string> {
  return new Set(
    manifest
      .listSkills()
      .filter((skill) => isPlacedIn(skill, target.id))
      .map((skill) => skill.name)
  );
}

export async function findUnmanagedSkills(
  target: Target,
  manifest: LibraryManifest
): Promise<UnmanagedSkill[]> {
  const managedNames = managedSkillNamesIn(target, manifest);
  const candidateNames = (await listFolderEntryNames(target.skillsFolder))
    .filter((name) => !managedNames.has(name))
    .toSorted();
  const found = await Promise.all(
    candidateNames.map(async (name) => {
      const obstacle = await findObstacle(target, name);
      if (obstacle?.kind !== "unmanaged-skill") return [];
      const folder = join(target.skillsFolder, name);
      return [{ name, folder, target: { id: target.id, name: target.name } }];
    })
  );
  return found.flat();
}
