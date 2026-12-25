import { messageOf } from "../../shared/error-message";
import type { BuiltInTargetId } from "../api";
import { IncompleteRecoveryError } from "../skills/folder-contents";
import {
  placeSkillFolder,
  type SkillFolderPlacement,
  type SkillFolderPlacementMode,
} from "../skills/place-skill-folder";
import type { SkillFile } from "../sources/source-adapter";
import { findEntry } from "../targets/placement-check";

export interface PlannedCopy {
  // Absent for the Library's own copy.
  targetId?: BuiltInTargetId;
  parentFolder: string;
  skillName: string;
  files: SkillFile[];
  mode: SkillFolderPlacementMode;
}

// Takes back the copies already placed, and says where the user's files are if
// that doesn't work for all of them.
async function rollBackAll(
  placements: SkillFolderPlacement[],
  error: unknown
): Promise<void> {
  const results = await Promise.allSettled(
    placements.map((placement) => placement.rollBack())
  );
  const failures: string[] = [];
  for (const [index, result] of results.entries()) {
    if (result.status === "fulfilled") continue;
    const { folder, displacedFolder } = placements[index]!;
    const original =
      displacedFolder && (await findEntry(displacedFolder))
        ? ` Original preserved at ${displacedFolder}.`
        : "";
    failures.push(`${folder} (${messageOf(result.reason)})${original}`);
  }
  if (failures.length > 0) {
    throw new IncompleteRecoveryError(
      `${messageOf(error)} Recovery incomplete for ${failures.join(", ")}`,
      { cause: error }
    );
  }
}

// Places every copy and puts them on record, or puts everything back.
export async function placeCopies(
  plannedCopies: PlannedCopy[],
  recordPlacements: (placements: SkillFolderPlacement[]) => Promise<void>
): Promise<SkillFolderPlacement[]> {
  const placements: SkillFolderPlacement[] = [];
  try {
    for (const copy of plannedCopies) {
      const { parentFolder, skillName, files, mode, targetId } = copy;
      placements.push(
        await placeSkillFolder(parentFolder, skillName, files, mode, !targetId)
      );
    }
    // Placing the rest took time.
    for (const { verifyAgain } of placements) await verifyAgain?.();
    await recordPlacements(placements);
  } catch (error) {
    await rollBackAll(placements, error);
    throw error;
  }
  return placements;
}
