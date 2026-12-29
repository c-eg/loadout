import { lstat } from "node:fs/promises";

// Looks at a link itself rather than what it leads to.
export async function findEntry(
  path: string
): Promise<"file" | "folder" | "link" | undefined> {
  try {
    const entry = await lstat(path);

    if (entry.isSymbolicLink()) {
      return "link";
    }

    return entry.isDirectory() ? "folder" : "file";
  } catch {
    return undefined;
  }
}
