import { createHash, randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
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
import { join, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { messageOf } from "../../shared/error-message";
import type { FolderVersion } from "../api";
import { moveAside, moveBack } from "../storage/atomic-rename";
import { retryOnTransientLock } from "../storage/transient-lock-retry";
import { hashFileDigests, isOsMetadataFile } from "./skill-content-hash";

export const skillEntryPoint = "SKILL.md";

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

// Reads the file, because its size and times can stay the same after a change.
async function describeFile(file: FileHandle): Promise<Entry> {
  const hash = createHash("sha256");
  const contents = file.createReadStream({ start: 0, autoClose: false });

  for await (const chunk of contents) {
    hash.update(chunk);
  }

  const { mode } = await file.stat();

  return {
    kind: "file",
    sha256: hash.digest("hex"),
    executeBits: mode & anyExecuteBit,
  };
}

async function describeEntry(path: string): Promise<Entry> {
  const entry = await lstat(path);

  if (entry.isSymbolicLink()) {
    return { kind: "link", target: await readlink(path) };
  }

  if (entry.isDirectory()) {
    return { kind: "folder" };
  }

  if (!entry.isFile()) {
    return { kind: "other" };
  }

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

  if (top.kind !== "folder") {
    return contents;
  }

  const entries = await readdir(root, { recursive: true, withFileTypes: true });

  for (const entry of entries) {
    if (entry.isFile() && isOsMetadataFile(entry.name)) {
      continue;
    }

    const path = join(entry.parentPath, entry.name);
    contents.set(
      relative(root, path).split(sep).join("/"),
      await describeEntry(path)
    );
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
  if (contents.get("")?.kind !== "folder") {
    return false;
  }

  for (const { kind } of contents.values()) {
    if (kind !== "file" && kind !== "folder") {
      return false;
    }
  }

  const found = placedFilesIn(contents);

  return (
    found.contentHash === contentHash &&
    (!executeBits || isDeepStrictEqual(found.executeBits, executeBits))
  );
}

// Something isn't where it was, and Loadout can't put it back. The message says
// what, and where it is.
export class IncompleteRecoveryError extends Error {}

// Something was saved to a file as Loadout deleted it, or may have been.
export class LostSaveError extends IncompleteRecoveryError {
  constructor(path: string, isCertain: boolean, cause: unknown) {
    super(
      `Something ${isCertain ? "was" : "may have been"} saved to ${path} just as Loadout deleted it. ${isCertain ? "That" : "If so, that"} save is lost, because Loadout couldn't put it back (${messageOf(cause)}).`,
      { cause }
    );
  }
}

// A program that has a file open can write to it at any moment. So this notices
// if that happens while it reads the file, and looks once more when it is gone.
// Programs can set when a file was modified, but not when it last changed.
async function deleteFile(
  path: string,
  expected: Entry,
  shownAs: string
): Promise<boolean> {
  const file = await open(path);

  async function lastChange() {
    return (await file.stat({ bigint: true })).ctimeNs;
  }

  try {
    let unchanged = false;
    // A lock can last for seconds, so every try looks again.
    await retryOnTransientLock(async () => {
      const before = await lastChange();
      unchanged =
        isDeepStrictEqual(await describeFile(file), expected) &&
        (await lastChange()) === before;

      if (unchanged) {
        await unlink(path);
      }
    });

    if (!unchanged) {
      return false;
    }

    // If nobody can tell, it counts as a save.
    const now = await describeFile(file).catch(() => undefined);

    if (isDeepStrictEqual(now, expected)) {
      return true;
    }

    try {
      const { mode } = await file.stat();
      const saved = await file.readFile();
      await retryOnTransientLock(() =>
        writeFile(path, saved, { flag: "wx", mode })
      );
    } catch (error) {
      throw new LostSaveError(shownAs, !!now, error);
    }

    return false;
  } finally {
    // What happened to a save matters more than this.
    await file.close().catch(() => {});
  }
}

function isEntryPoint({ name }: Dirent): boolean {
  return name === skillEntryPoint;
}

// Deletes what was found at a path and nothing else. False if anything is left,
// because it was saved since. Nothing else can use the path meanwhile.
export async function deleteContents(
  root: string,
  found: FolderContents,
  // Where the user knows it from.
  shownAs: string
): Promise<boolean> {
  async function deleteAt(path: string, inside: string): Promise<boolean> {
    const expected = found.get(inside);
    const now = await lstat(path);

    if (expected?.kind === "file" && now.isFile()) {
      return deleteFile(path, expected, join(shownAs, inside));
    }

    if (expected?.kind !== "folder" || !now.isDirectory()) {
      if (!isDeepStrictEqual(await describeEntry(path), expected)) {
        return false;
      }

      await retryOnTransientLock(() => unlink(path));

      return true;
    }

    function list() {
      return readdir(path, { withFileTypes: true });
    }

    let deleted = true;

    for (const entry of await list()) {
      if (!isEntryPoint(entry)) {
        deleted = (await deleteEntry(path, entry, inside)) && deleted;
      }
    }

    // Goes last, and only by itself. Otherwise what is left would no longer look
    // like a Skill, and the user could not delete it here.
    const rest = await list();

    if (!deleted || !rest.every(isEntryPoint)) {
      return false;
    }

    for (const entry of rest) {
      if (!(await deleteEntry(path, entry, inside))) {
        return false;
      }
    }

    try {
      await retryOnTransientLock(() => rmdir(path));

      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOTEMPTY") {
        return false;
      }

      throw error;
    }
  }

  // Renames it first, so nothing that goes by its name can get in between. An
  // editor can save by replacing a file, and a link can take a folder's place.
  async function deleteEntry(parent: string, entry: Dirent, above: string) {
    const path = join(parent, entry.name);
    const inside = above ? `${above}/${entry.name}` : entry.name;

    if (!found.has(inside)) {
      if (!entry.isFile() || !isOsMetadataFile(entry.name)) {
        return false;
      }

      await retryOnTransientLock(() => unlink(path));

      return true;
    }

    const doomed = join(parent, randomUUID());
    await moveAside(path, doomed);
    let deleted = false;

    try {
      deleted = await deleteAt(doomed, inside);

      return deleted;
    } finally {
      // The entry keeps its temporary name if something else was saved under
      // its real one.
      if (!deleted) {
        await moveBack(doomed, path).catch(() => {});
      }
    }
  }

  return deleteAt(root, "");
}
