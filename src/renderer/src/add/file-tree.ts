import type { SkillPreview } from "../../../shared/loadout-bridge";

export type FileTreeEntry =
  | { kind: "folder"; name: string; entries: FileTreeEntry[] }
  | { kind: "file"; name: string; isScript: boolean };

function splitPath(path: string) {
  const end = path.lastIndexOf("/");
  return { folder: path.slice(0, Math.max(end, 0)), name: path.slice(end + 1) };
}

// Puts a Skill's files, listed by path, back in their folders.
export function fileTree({
  files,
  scriptFiles,
}: Pick<SkillPreview, "files" | "scriptFiles">): FileTreeEntry[] {
  const top: FileTreeEntry[] = [];
  const folders = new Map([["", top]]);

  function entriesOf(path: string): FileTreeEntry[] {
    const known = folders.get(path);
    if (known) return known;
    const { folder, name } = splitPath(path);
    const entries: FileTreeEntry[] = [];
    folders.set(path, entries);
    entriesOf(folder).push({ kind: "folder", name, entries });
    return entries;
  }

  for (const file of files) {
    const { folder, name } = splitPath(file);
    const isScript = scriptFiles.includes(file);
    entriesOf(folder).push({ kind: "file", name, isScript });
  }
  return top;
}
