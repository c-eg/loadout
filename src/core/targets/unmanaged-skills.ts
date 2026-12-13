import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Target, UnmanagedSkill } from "../api";
import type { LibraryManifest } from "../library/library-manifest-file";
import { isSkillFolder } from "../skills/skill-folder";
import { isToolOwnedFolder } from "./built-in-target-presets";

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
      .filter((skill) =>
        skill.placements.some((placement) => placement.targetId === target.id)
      )
      .map((skill) => skill.name)
  );
}

export async function findUnmanagedSkills(
  target: Target,
  manifest: LibraryManifest
): Promise<UnmanagedSkill[]> {
  const managedNames = managedSkillNamesIn(target, manifest);
  const candidateNames = (await listFolderEntryNames(target.skillsFolder))
    .filter(
      (name) => !managedNames.has(name) && !isToolOwnedFolder(target.id, name)
    )
    .toSorted();
  const found = await Promise.all(
    candidateNames.map(async (name) => {
      const folder = join(target.skillsFolder, name);
      return (await isSkillFolder(folder))
        ? [{ name, folder, target: { id: target.id, name: target.name } }]
        : [];
    })
  );
  return found.flat();
}
