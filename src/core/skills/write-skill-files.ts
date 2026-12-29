import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  SourceUnavailableError,
  type SkillFile,
} from "../sources/source-adapter";
import {
  placedFilesIn,
  readContents,
  type PlacedFiles,
} from "./folder-contents";
import { hashSkillFiles } from "./skill-content-hash";
import { assertSafeSkillFilePath } from "./skill-file-paths";

// This version of the Skill can't be kept here, whenever it is tried.
export class UnstorableSkillError extends SourceUnavailableError {
  constructor(
    readonly skillName: string,
    path?: string
  ) {
    super(
      `This drive can't keep every file in ${skillName} under its own name${path ? `, such as ${path}` : ""}.`
    );
  }
}

// What writing a file into a new folder ends in if its name isn't possible
// there, or is taken by one that differs only in letter case.
const impossibleNameCodes = new Set([
  "EEXIST",
  "EINVAL",
  "EISDIR",
  "ENAMETOOLONG",
  "ENOENT",
  "ENOTDIR",
]);

const executableFileMode = 0o777;
const regularFileMode = 0o666;

/** Returns the files as written, after checking for names that collided on disk. */
export async function writeSkillFiles(
  folder: string,
  skillName: string,
  files: SkillFile[]
): Promise<PlacedFiles> {
  for (const file of files) {
    assertSafeSkillFilePath(file.path);
    const path = join(folder, ...file.path.split("/"));

    try {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, file.content, {
        mode: file.executable ? executableFileMode : regularFileMode,
      });
    } catch (error) {
      if (
        impossibleNameCodes.has((error as NodeJS.ErrnoException).code ?? "")
      ) {
        throw new UnstorableSkillError(skillName, file.path);
      }

      throw error;
    }
  }

  const written = await readContents(folder);
  const placed = placedFilesIn(written);

  // A collision such as Docs and docs would make a fresh copy look Modified.
  if (placed.contentHash !== hashSkillFiles(files)) {
    throw new UnstorableSkillError(
      skillName,
      files.find(({ path }) => !written.has(path))?.path
    );
  }

  return placed;
}
