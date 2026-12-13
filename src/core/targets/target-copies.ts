import { lstat } from "node:fs/promises";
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

export async function checkCopyFolder(
  folder: string,
  placedContentHash: string
): Promise<TargetCopyState> {
  // A copy loadout can't read, or one replaced by a file, can't be shown to
  // match the Library, so it counts as modified and is never deleted unasked.
  try {
    await lstat(folder);
  } catch (error) {
    return isMissingPathError(error) ? "missing" : "modified";
  }
  try {
    const files = await readSkillFolder(folder);
    return hashSkillFiles(files) === placedContentHash ? "synced" : "modified";
  } catch {
    return "modified";
  }
}
