import { createHash } from "node:crypto";
import type { SkillFile } from "../sources/source-adapter";

const hashAlgorithm = "sha256";

// Finder and Explorer drop these into folders people merely browse.
const osMetadataFileNames = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

export function isOsMetadataFile(fileName: string): boolean {
  return osMetadataFileNames.has(fileName.toLowerCase());
}

function fileNameOf({ path }: SkillFile): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function byPath(a: SkillFile, b: SkillFile): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

function withoutOsMetadata(files: SkillFile[]): SkillFile[] {
  return files
    .filter((file) => !isOsMetadataFile(fileNameOf(file)))
    .toSorted(byPath);
}

export function listExecutables(files: SkillFile[]): string[] {
  return withoutOsMetadata(files)
    .filter(({ executable }) => executable)
    .map(({ path }) => path);
}

export function hashSkillFiles(files: SkillFile[]): string {
  const skillHash = createHash(hashAlgorithm);
  for (const file of withoutOsMetadata(files)) {
    const fileHash = createHash(hashAlgorithm)
      .update(file.content)
      .digest("hex");
    skillHash.update(`${file.path}\0${fileHash}\n`);
  }
  return `${hashAlgorithm}:${skillHash.digest("hex")}`;
}
