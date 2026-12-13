import { readdir, readFile, symlink } from "node:fs/promises";
import { join, relative, sep } from "node:path";

export function linkFolder(target: string, linkPath: string): Promise<void> {
  return symlink(
    target,
    linkPath,
    process.platform === "win32" ? "junction" : "dir"
  );
}

export async function filesIn(folder: string): Promise<Record<string, string>> {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  const files = entries.filter((entry) => entry.isFile());
  return Object.fromEntries(
    await Promise.all(
      files.map(async (file) => {
        const path = join(file.parentPath, file.name);
        return [
          relative(folder, path).split(sep).join("/"),
          await readFile(path, "utf8"),
        ];
      })
    )
  );
}
