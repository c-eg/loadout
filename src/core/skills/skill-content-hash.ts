import { createHash } from "node:crypto";
import type { SkillFile } from "../sources/source-adapter";

const hashAlgorithm = "sha256";

function byPath(a: SkillFile, b: SkillFile): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

export function hashSkillFiles(files: SkillFile[]): string {
  const skillHash = createHash(hashAlgorithm);
  for (const file of files.toSorted(byPath)) {
    const fileHash = createHash(hashAlgorithm)
      .update(file.content)
      .digest("hex");
    skillHash.update(`${file.path}\0${fileHash}\n`);
  }
  return `${hashAlgorithm}:${skillHash.digest("hex")}`;
}
