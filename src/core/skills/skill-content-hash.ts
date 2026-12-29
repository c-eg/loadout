import { createHash } from "node:crypto";
import type { SkillFile } from "../sources/source-adapter";

const hashAlgorithm = "sha256";

// Finder and Explorer drop these into folders people merely browse.
const osMetadataFileNames = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

export function isOsMetadataFile(fileName: string): boolean {
  return osMetadataFileNames.has(fileName.toLowerCase());
}

interface FileDigest {
  path: string;
  sha256: string;
}

function fileNameOf({ path }: FileDigest): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function byPath(a: FileDigest, b: FileDigest): number {
  if (a.path === b.path) {
    return 0;
  }

  return a.path < b.path ? -1 : 1;
}

export function hashFileDigests(files: FileDigest[]): string {
  const skillHash = createHash(hashAlgorithm);
  const skillFiles = files.filter(
    (file) => !isOsMetadataFile(fileNameOf(file))
  );

  for (const { path, sha256 } of skillFiles.toSorted(byPath)) {
    skillHash.update(`${path}\0${sha256}\n`);
  }

  return `${hashAlgorithm}:${skillHash.digest("hex")}`;
}

export function hashSkillFiles(files: SkillFile[]): string {
  return hashFileDigests(
    files.map(({ path, content }) => ({
      path,
      sha256: createHash(hashAlgorithm).update(content).digest("hex"),
    }))
  );
}
