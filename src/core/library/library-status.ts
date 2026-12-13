import type { LibraryStatus, SkillSource } from "../api";
import { describeSourceLocation } from "../sources/source-adapter";
import type { LibraryManifest } from "./library-manifest-file";

function isSameSkillSource(a: SkillSource, b: SkillSource): boolean {
  return (
    a.repository.toLowerCase() === b.repository.toLowerCase() &&
    a.path === b.path
  );
}

export function libraryStatusOf(
  manifest: LibraryManifest,
  name: string,
  source: SkillSource
): LibraryStatus {
  const existing = manifest.findSkill(name);
  if (!existing) {
    return { kind: "not-in-library" };
  }
  if (isSameSkillSource(existing.source, source)) {
    return { kind: "already-in-library" };
  }
  return {
    kind: "name-conflict",
    existingSource: existing.source,
    explanation: `Your Library already has a Skill named ${name} from ${describeSourceLocation(existing.source)}. Remove that Skill from your Library first if you want to install this one instead.`,
  };
}

export function assertNewToLibrary(
  manifest: LibraryManifest,
  name: string,
  source: SkillSource
): void {
  const status = libraryStatusOf(manifest, name, source);
  if (status.kind === "already-in-library") {
    throw new Error(`${name} is already in your Library.`);
  }
  if (status.kind === "name-conflict") {
    throw new Error(status.explanation);
  }
}
