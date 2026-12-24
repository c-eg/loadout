import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Target, UnmanagedSkill } from "../api";
import {
  isPlacedIn,
  type LibraryManifest,
} from "../library/library-manifest-file";
import { findDescription } from "../skills/skill-inspector";
import { isMissingPathError } from "../storage/missing-path";
import { findEntry, findObstacle } from "./placement-check";

// No folder is an empty one. One that can't be read isn't.
async function listFolderEntryNames(folder: string): Promise<string[]> {
  try {
    return await readdir(folder);
  } catch (error) {
    if (isMissingPathError(error)) return [];
    throw error;
  }
}

// Follows a linked folder, as the AI tool does. Reading can't change it.
async function readDescription(folder: string): Promise<string | undefined> {
  try {
    return findDescription(await readFile(join(folder, "SKILL.md"), "utf8"));
  } catch {
    return undefined;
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

// Skill names and tool-owned folders are lowercase. Where the volume ignores
// letter case, a folder renamed to PDF-Tools is still the copy Loadout placed
// as pdf-tools. Elsewhere the two are separate folders.
async function placementNameOf(
  entryName: string,
  entryNames: readonly string[],
  skillsFolder: string
): Promise<string> {
  const placementName = entryName.toLowerCase();
  return placementName !== entryName &&
    !entryNames.includes(placementName) &&
    (await findEntry(join(skillsFolder, placementName)))
    ? placementName
    : entryName;
}

export async function findUnmanagedSkills(
  target: Target,
  manifest: LibraryManifest
): Promise<UnmanagedSkill[]> {
  const managedNames = managedSkillNamesIn(target, manifest);
  const entryNames = await listFolderEntryNames(target.skillsFolder);
  const found = await Promise.all(
    entryNames.toSorted().map(async (name) => {
      const placementName = await placementNameOf(
        name,
        entryNames,
        target.skillsFolder
      );
      if (managedNames.has(placementName)) return [];
      const obstacle = await findObstacle(target, placementName);
      if (obstacle?.kind !== "unmanaged-skill") return [];
      const folder = join(target.skillsFolder, name);
      const description = await readDescription(folder);
      return [
        {
          name,
          ...(placementName !== name && { placementName }),
          ...(description && { description }),
          folder,
          target: { id: target.id, name: target.name },
        },
      ];
    })
  );
  return found.flat();
}
