import { lstat, readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { TargetCopyState } from "../api";
import type { SkillFile } from "../sources/source-adapter";
import { isMissingPathError } from "../storage/missing-path";
import { removeWithTransientLockRetry } from "../storage/remove-with-retry";
import {
  isAsPlaced,
  readContents,
  skillEntryPoint,
  type FolderContents,
  type PlacedFiles,
} from "./folder-contents";

const anyExecuteBit = 0o111;

// Throws if Loadout can't tell.
export async function looksLikeSkill(folder: string): Promise<boolean> {
  try {
    const names = await readdir(folder);

    return (
      names.includes(skillEntryPoint) &&
      (await stat(join(folder, skillEntryPoint))).isFile()
    );
  } catch (error) {
    if (isMissingPathError(error)) {
      return false;
    }

    throw error;
  }
}

export async function isSkillFolder(folder: string): Promise<boolean> {
  return looksLikeSkill(folder).catch(() => false);
}

export async function readSkillFolder(folder: string): Promise<SkillFile[]> {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });

  return Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        const [content, { mode }] = await Promise.all([
          readFile(path),
          stat(path),
        ]);

        return {
          path: relative(folder, path).split(sep).join("/"),
          content,
          executable: (mode & anyExecuteBit) !== 0,
        };
      })
  );
}

export async function checkCopyFolder(
  folder: string,
  placed: PlacedFiles
): Promise<{ state: TargetCopyState; contents?: FolderContents }> {
  // A copy Loadout can't read, or one replaced by a file or link, can't be shown
  // to match the Library, so it counts as modified and is never deleted unasked.
  try {
    await lstat(folder);
  } catch (error) {
    return { state: isMissingPathError(error) ? "missing" : "modified" };
  }

  const contents = await readContents(folder).catch(() => undefined);
  const isSynced = !!contents && isAsPlaced(contents, placed);

  return { state: isSynced ? "synced" : "modified", contents };
}

export async function removeSkillFolder(folder: string): Promise<void> {
  await removeWithTransientLockRetry(folder, { recursive: true, force: true });
}
