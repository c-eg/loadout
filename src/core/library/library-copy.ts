import { basename } from "node:path";
import { messageOf } from "../../shared/error-message";
import { hashSkillFiles, isOsMetadataFile } from "../skills/skill-content-hash";
import { checkCopyFolder, readSkillFolder } from "../skills/skill-folder";
import type { SkillFile } from "../sources/source-adapter";
import type { ManagedSkill } from "./library-manifest-file";

// Refuses if its files changed outside Loadout. Nobody chose those, so they
// never spread to a Target.
export async function readLibraryCopy(
  folder: string,
  skill: ManagedSkill
): Promise<SkillFile[]> {
  const files = await readSkillFolder(folder).catch((error: unknown) => {
    throw new Error(
      `Loadout couldn't read ${skill.name} in your Library: ${messageOf(error)}`,
      { cause: error }
    );
  });
  // The files just read are the ones that get copied, so check them, not only
  // the folder.
  const { executeBits } = skill;
  const asPlaced =
    hashSkillFiles(files) === skill.contentHash &&
    files.every(
      ({ path, executable }) =>
        !executeBits ||
        isOsMetadataFile(basename(path)) ||
        executable === Object.hasOwn(executeBits, path)
    );

  if (!asPlaced || (await checkCopyFolder(folder, skill)).state !== "synced") {
    throw new Error(
      `The Library copy of ${skill.name} changed outside Loadout. Check its files and try again.`
    );
  }

  return files;
}
