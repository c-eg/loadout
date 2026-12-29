import { skillEntryPoint } from "../skills/folder-contents";
import type { TreeEntryJson } from "./github-repositories";

export interface CandidateFolder {
  path: string;
  blobs: TreeEntryJson[];
  children: CandidateFolder[];
}

const symlinkFileMode = "120000";

export function isSymlink({ mode }: TreeEntryJson): boolean {
  return mode === symlinkFileMode;
}

export function symlinkMessage(path: string): string {
  return `This Skill contains a symbolic link (${path}), which Loadout doesn't support.`;
}

function folderHoldingEntryPoint(entry: TreeEntryJson): string | undefined {
  if (entry.type !== "blob") {
    return undefined;
  }

  if (entry.path === skillEntryPoint) {
    return "";
  }

  const suffix = `/${skillEntryPoint}`;

  return entry.path.endsWith(suffix)
    ? entry.path.slice(0, -suffix.length)
    : undefined;
}

function* containingFolders(path: string) {
  yield "";
  let slash = path.indexOf("/");

  while (slash > 0) {
    yield path.slice(0, slash);
    slash = path.indexOf("/", slash + 1);
  }
}

// Index each blob under its candidate ancestors. A valid Skill owns its
// entire subtree, so we only need to inspect children of rejected folders.
export function indexSkillFolders(
  tree: TreeEntryJson[],
  exact: boolean
): CandidateFolder[] {
  const candidates = new Map<string, CandidateFolder>();

  for (const entry of tree) {
    const path = folderHoldingEntryPoint(entry);

    if (path !== undefined && (!exact || path === "")) {
      candidates.set(path, { path, blobs: [], children: [] });
    }
  }

  const roots: CandidateFolder[] = [];

  for (const entry of tree) {
    if (entry.type !== "blob") {
      continue;
    }

    let parent: CandidateFolder | undefined;

    for (const path of containingFolders(entry.path)) {
      const candidate = candidates.get(path);

      if (!candidate) {
        continue;
      }

      const relativePath =
        path === "" ? entry.path : entry.path.slice(path.length + 1);
      candidate.blobs.push({ ...entry, path: relativePath });

      if (relativePath === skillEntryPoint) {
        (parent?.children ?? roots).push(candidate);
      }

      parent = candidate;
    }
  }

  return roots;
}
