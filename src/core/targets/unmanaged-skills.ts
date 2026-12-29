import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Target, UnmanagedSkill } from "../api";
import {
  isPlacedIn,
  type LibraryManifest,
} from "../library/library-manifest-file";
import { looksLikeSkill } from "../skills/skill-folder";
import { findDescription } from "../skills/skill-inspector";
import { findEntry } from "../storage/find-entry";
import { isMissingPathError } from "../storage/missing-path";
import { isToolOwnedFolder } from "./built-in-target-presets";

// No folder is an empty one. One that can't be read isn't.
async function listFolderEntryNames(folder: string): Promise<string[]> {
  try {
    return await readdir(folder);
  } catch (error) {
    if (isMissingPathError(error)) {
      return [];
    }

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
): Promise<{
  skills: UnmanagedSkill[];
  // The names of folders Loadout can't look into just now.
  unseen: string[];
}> {
  const { id, name: targetName, skillsFolder } = target;
  const managedNames = managedSkillNamesIn(target, manifest);
  const entryNames = await listFolderEntryNames(skillsFolder);
  const unseen: string[] = [];
  const found = await Promise.all(
    entryNames.toSorted().map(async (name) => {
      const placementName = await placementNameOf(
        name,
        entryNames,
        skillsFolder
      );

      if (managedNames.has(placementName)) {
        return [];
      }

      if (isToolOwnedFolder(id, placementName)) {
        return [];
      }

      const folder = join(skillsFolder, name);

      try {
        if (!(await looksLikeSkill(folder))) {
          return [];
        }
      } catch {
        unseen.push(placementName);

        return [];
      }

      const description = await readDescription(folder);

      return [
        {
          name,
          ...(placementName !== name && { placementName }),
          ...(description && { description }),
          folder,
          target: { id, name: targetName },
        },
      ];
    })
  );

  return { skills: found.flat(), unseen };
}
