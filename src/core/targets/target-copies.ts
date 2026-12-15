import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { messageOf } from "../../shared/error-message";
import type { TargetCopyState } from "../api";
import { hashSkillFiles } from "../skills/skill-content-hash";
import {
  moveFolder,
  readSkillFolder,
  removeSkillFolder,
  workingFolderFor,
} from "../skills/skill-folder";

const missingPathCodes = new Set(["ENOENT", "ENOTDIR"]);

function isMissingPathError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    missingPathCodes.has(error.code)
  );
}

// Loadout only ever places real files and folders, so anything else (such as a
// folder link) means the copy was changed outside Loadout.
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
  // A copy Loadout can't read, or one replaced by a file or link, can't be shown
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

export type SyncedCopyRemovalOutcome = "removed" | "modified" | "missing";

export async function removeSyncedSkillFolder(
  parentFolder: string,
  skillName: string,
  placedContentHash: string
): Promise<SyncedCopyRemovalOutcome> {
  const liveFolder = join(parentFolder, skillName);
  const initial = await checkCopyFolder(liveFolder, placedContentHash);
  if (initial !== "synced") {
    return initial;
  }
  const displacedFolder = workingFolderFor(
    parentFolder,
    skillName,
    "displaced"
  );
  try {
    await moveFolder(liveFolder, displacedFolder);
  } catch (error) {
    if (isMissingPathError(error)) {
      return "missing";
    }
    throw error;
  }
  // Verify the folder we actually moved, including any edits saved during
  // Windows lock retries before the rename completed.
  const verified = await checkCopyFolder(displacedFolder, placedContentHash);
  if (verified === "synced") {
    await removeSkillFolder(displacedFolder);
    return "removed";
  }
  if (verified === "missing") {
    return "missing";
  }
  try {
    await moveFolder(displacedFolder, liveFolder);
  } catch (recoveryError) {
    throw new Error(
      `Could not restore modified copy at ${liveFolder} (${messageOf(recoveryError)}). Original preserved at ${displacedFolder}.`,
      { cause: recoveryError }
    );
  }
  return "modified";
}
