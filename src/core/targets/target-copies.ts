import { lstat, readdir } from "node:fs/promises";
import type { TargetCopyState } from "../api";
import { hashSkillFiles } from "../skills/skill-content-hash";
import { readSkillFolder } from "../skills/skill-folder";

const missingPathCodes = new Set(["ENOENT", "ENOTDIR"]);

function isMissingPathError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    missingPathCodes.has(error.code)
  );
}

// loadout only ever places real files and folders, so anything else (such as a
// folder link) means the copy was changed outside loadout.
async function holdsOnlyFilesAndFolders(folder: string): Promise<boolean> {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  return entries.every((entry) => entry.isFile() || entry.isDirectory());
}

export async function checkCopyFolder(
  folder: string,
  placedContentHash: string
): Promise<TargetCopyState> {
  // A copy loadout can't read, or one replaced by a file or link, can't be shown
  // to match the Library, so it counts as modified and is never deleted unasked.
  try {
    if (!(await lstat(folder)).isDirectory()) {
      return "modified";
    }
  } catch (error) {
    return isMissingPathError(error) ? "missing" : "modified";
  }
  try {
    if (!(await holdsOnlyFilesAndFolders(folder))) {
      return "modified";
    }
    const files = await readSkillFolder(folder);
    return hashSkillFiles(files) === placedContentHash ? "synced" : "modified";
  } catch {
    return "modified";
  }
}
