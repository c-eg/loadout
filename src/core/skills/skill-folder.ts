import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import type { SkillFile } from "../sources/source-adapter";
import { renameWithTransientLockRetry } from "../storage/atomic-rename";
import { removeWithTransientLockRetry } from "../storage/remove-with-retry";

export const skillEntryPoint = "SKILL.md";

export type SkillFolderPlacementMode = "create" | "replace";

export interface SkillFolderPlacement {
  commit(): Promise<void>;
  rollBack(): Promise<void>;
}

const executableFileMode = 0o777;
const regularFileMode = 0o666;
const anyExecuteBit = 0o111;
const windowsDrivePrefix = /^[a-zA-Z]:/;

export function isSafeSkillFilePath(path: string): boolean {
  if (path === "" || path.includes("\\") || path.includes("\0")) {
    return false;
  }
  const segments = path.split("/");
  return (
    !windowsDrivePrefix.test(segments[0] ?? "") &&
    segments.every(
      (segment) => segment !== "" && segment !== "." && segment !== ".."
    )
  );
}

export function unsafeSkillFilePathMessage(path: string): string {
  return `This Skill contains an unsafe file path: ${path}`;
}

export function assertSafeSkillFilePath(path: string): void {
  if (!isSafeSkillFilePath(path)) {
    throw new Error(unsafeSkillFilePathMessage(path));
  }
}

export function findUnsafeSkillFilePath(
  paths: Iterable<string>
): string | undefined {
  for (const path of paths) {
    if (!isSafeSkillFilePath(path)) {
      return path;
    }
  }
  return undefined;
}

async function writeFilesInto(folder: string, files: SkillFile[]) {
  for (const file of files) {
    assertSafeSkillFilePath(file.path);
    const path = join(folder, ...file.path.split("/"));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.content, {
      mode: file.executable ? executableFileMode : regularFileMode,
    });
  }
}

export async function isSkillFolder(folder: string): Promise<boolean> {
  try {
    const names = await readdir(folder);
    return (
      names.includes(skillEntryPoint) &&
      (await stat(join(folder, skillEntryPoint))).isFile()
    );
  } catch {
    return false;
  }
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

export async function removeSkillFolder(folder: string): Promise<void> {
  await removeWithTransientLockRetry(folder, { recursive: true, force: true });
}

function workingFolderFor(
  parentFolder: string,
  skillName: string,
  purpose: "staging" | "displaced"
): string {
  return join(parentFolder, `.${skillName}.${randomUUID()}.loadout-${purpose}`);
}

function moveFolder(from: string, to: string): Promise<void> {
  return renameWithTransientLockRetry(from, to, { overwrite: "forbid" });
}

export async function placeSkillFolder(
  parentFolder: string,
  skillName: string,
  files: SkillFile[],
  mode: SkillFolderPlacementMode
): Promise<SkillFolderPlacement> {
  await mkdir(parentFolder, { recursive: true });
  const skillFolder = join(parentFolder, skillName);
  const stagingFolder = workingFolderFor(parentFolder, skillName, "staging");
  try {
    await writeFilesInto(stagingFolder, files);
    if (mode === "create") {
      await moveFolder(stagingFolder, skillFolder);
      return {
        commit: () => Promise.resolve(),
        rollBack: () => removeSkillFolder(skillFolder),
      };
    }
    const displacedFolder = workingFolderFor(
      parentFolder,
      skillName,
      "displaced"
    );
    await moveFolder(skillFolder, displacedFolder);
    try {
      await moveFolder(stagingFolder, skillFolder);
    } catch (error) {
      await moveFolder(displacedFolder, skillFolder);
      throw error;
    }
    return {
      commit: () => removeSkillFolder(displacedFolder),
      async rollBack() {
        await removeSkillFolder(skillFolder);
        await moveFolder(displacedFolder, skillFolder);
      },
    };
  } catch (error) {
    await removeSkillFolder(stagingFolder);
    throw error;
  }
}
