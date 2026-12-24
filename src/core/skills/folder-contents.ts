import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  open,
  readdir,
  readlink,
  rmdir,
  unlink,
  writeFile,
  type FileHandle,
} from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { FolderVersion } from "../api";
import { moveAside, moveBack } from "../storage/atomic-rename";
import { retryOnTransientLock } from "../storage/transient-lock-retry";
import { hashFileDigests, isOsMetadataFile } from "./skill-content-hash";

// A link counts by where it leads, because replacing or deleting it leaves the
// linked files alone.
type Entry =
  | { kind: "file"; sha256: string; executeBits: number }
  | { kind: "link"; target: string }
  | { kind: "folder" | "other" };

// Everything the user could lose at a path, whatever is there, by where it is
// inside. The path itself is "".
export type FolderContents = ReadonlyMap<string, Entry>;

// What tells a copy as Loadout placed it from one changed since. Which files
// can run is read back after placing them, because not every filesystem keeps
// that. On Windows none can.
export interface PlacedFiles {
  contentHash: string;
  // Who can run each file that anyone can, by its path.
  executeBits?: Record<string, number>;
}

const anyExecuteBit = 0o111;

function pathInside(root: string, path: string): string {
  return relative(root, path).split(sep).join("/");
}

// Reads the file, because its size and times can stay the same after a change.
async function describeFile(file: FileHandle): Promise<Entry> {
  const hash = createHash("sha256");
  const contents = file.createReadStream({ start: 0, autoClose: false });
  for await (const chunk of contents) hash.update(chunk);
  const { mode } = await file.stat();
  return {
    kind: "file",
    sha256: hash.digest("hex"),
    executeBits: mode & anyExecuteBit,
  };
}

async function describeEntry(path: string): Promise<Entry> {
  const entry = await lstat(path);
  if (entry.isSymbolicLink())
    return { kind: "link", target: await readlink(path) };
  if (entry.isDirectory()) return { kind: "folder" };
  if (!entry.isFile()) return { kind: "other" };
  const file = await open(path);
  try {
    return await describeFile(file);
  } finally {
    await file.close();
  }
}

export async function readContents(root: string): Promise<FolderContents> {
  const top = await describeEntry(root);
  const contents = new Map([["", top]]);
  if (top.kind !== "folder") return contents;
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && isOsMetadataFile(entry.name)) continue;
    const path = join(entry.parentPath, entry.name);
    contents.set(pathInside(root, path), await describeEntry(path));
  }
  return contents;
}

export function versionOf(contents: FolderContents): FolderVersion {
  return createHash("sha256")
    .update(
      [...contents]
        .map((entry) => JSON.stringify(entry))
        .toSorted()
        .join("\n")
    )
    .digest("hex");
}

export function placedFilesIn(contents: FolderContents): Required<PlacedFiles> {
  const files = [...contents].flatMap(([path, entry]) =>
    entry.kind === "file" ? [{ path, ...entry }] : []
  );
  return {
    contentHash: hashFileDigests(files),
    executeBits: Object.fromEntries(
      files
        .filter(({ executeBits }) => executeBits)
        .map(({ path, executeBits }) => [path, executeBits])
    ),
  };
}

// Loadout only ever places real files and folders, so anything else (such as a
// folder link) means the copy was changed outside Loadout.
export function isAsPlaced(
  contents: FolderContents,
  { contentHash, executeBits }: PlacedFiles
): boolean {
  if (contents.get("")?.kind !== "folder") return false;
  for (const { kind } of contents.values())
    if (kind !== "file" && kind !== "folder") return false;
  const found = placedFilesIn(contents);
  return (
    found.contentHash === contentHash &&
    (!executeBits || isDeepStrictEqual(found.executeBits, executeBits))
  );
}

// A program that has a file open can write to it until it is gone, so this looks
// once more then.
async function deleteUnchanged(
  path: string,
  expected: Entry
): Promise<boolean> {
  if (!isDeepStrictEqual(await describeEntry(path), expected)) return false;
  const file = expected.kind === "file" ? await open(path) : undefined;
  try {
    await retryOnTransientLock(() => unlink(path));
    if (!file || isDeepStrictEqual(await describeFile(file), expected))
      return true;
    const { mode } = await file.stat();
    await writeFile(path, await file.readFile(), { flag: "wx", mode });
    return false;
  } finally {
    await file?.close();
  }
}

// Renames the file or link first, so an editor that saves by replacing it can't
// get in between.
async function deleteEntry(path: string, expected: Entry): Promise<boolean> {
  const doomed = join(dirname(path), randomUUID());
  await moveAside(path, doomed);
  let deleted = false;
  try {
    deleted = await deleteUnchanged(doomed, expected);
    return deleted;
  } finally {
    // It keeps that name if something else was saved under its own.
    if (!deleted) await moveBack(doomed, path).catch(() => {});
  }
}

// Deletes what was found at a path and nothing else. False if anything is left,
// because it was saved since.
export async function deleteContents(
  root: string,
  found: FolderContents
): Promise<boolean> {
  async function deletePath(path: string): Promise<boolean> {
    const expected = found.get(pathInside(root, path));
    const entry = await lstat(path);
    if (!entry.isDirectory()) {
      if (expected) return deleteEntry(path, expected);
      if (!entry.isFile() || !isOsMetadataFile(basename(path))) return false;
      await retryOnTransientLock(() => unlink(path));
      return true;
    }
    let deleted = expected?.kind === "folder";
    for (const name of await readdir(path))
      deleted = (await deletePath(join(path, name))) && deleted;
    if (!deleted) return false;
    try {
      await retryOnTransientLock(() => rmdir(path));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOTEMPTY") return false;
      throw error;
    }
  }
  return deletePath(root);
}
