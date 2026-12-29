import { messageOf } from "../../shared/error-message";
import type { BuiltInTargetId } from "../api";
import { IncompleteRecoveryError } from "../skills/folder-contents";
import {
  placeSkillFolder,
  type SkillFolderPlacement,
  type SkillFolderPlacementMode,
} from "../skills/place-skill-folder";
import type { SkillFile } from "../sources/source-adapter";
import { findEntry } from "../storage/find-entry";

export interface PlannedCopy {
  // Absent for the Library's own copy.
  targetId?: BuiltInTargetId;
  parentFolder: string;
  skillName: string;
  files: SkillFile[];
  mode: SkillFolderPlacementMode;
}

export interface WrittenCopy extends PlannedCopy {
  placement: SkillFolderPlacement;
}

// Takes back the copies already written, and says where the user's files are if
// that doesn't work for all of them.
async function rollBackAll(
  written: WrittenCopy[],
  error: unknown
): Promise<void> {
  const results = await Promise.allSettled(
    written.map(({ placement }) => placement.rollBack())
  );
  const failures: string[] = [];

  for (const [index, { placement }] of written.entries()) {
    const result = results[index];

    if (result?.status !== "rejected") {
      continue;
    }

    const { folder, displacedFolder } = placement;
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

/**
 * Writes and verifies the copies before recording them. If any step fails,
 * attempts to roll back every written copy and reports any recovery failures.
 */
export async function writeCopies<Recorded>(
  plannedCopies: PlannedCopy[],
  record: (written: WrittenCopy[]) => Promise<Recorded>
): Promise<{ written: WrittenCopy[]; recorded: Recorded }> {
  const written: WrittenCopy[] = [];

  try {
    for (const copy of plannedCopies) {
      const { parentFolder, skillName, files, mode, targetId } = copy;
      const placement = await placeSkillFolder({
        parentFolder,
        skillName,
        files,
        mode,
        isLibraryCopy: !targetId,
      });
      written.push({ ...copy, placement });
    }

    // Earlier copies may have changed while the remaining copies were written.
    for (const { placement } of written) {
      await placement.verifyAgain?.();
    }

    return { written, recorded: await record(written) };
  } catch (error) {
    await rollBackAll(written, error);
    throw error;
  }
}
