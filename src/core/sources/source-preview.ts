import { describeSourceLocation } from "../../shared/source-location";
import type { SourcePreview } from "../api";
import type { LibraryManifest } from "../library/library-manifest-file";
import { libraryStatusOf } from "../library/library-status";
import type { SourceDiscovery } from "./source-adapter";

export function previewDiscoveredSkills(
  discovery: SourceDiscovery,
  manifest: LibraryManifest
): SourcePreview {
  const { repository, url, path, branch, skills, rejectedFolders } = discovery;

  if (skills.length === 0) {
    const [only, ...others] = rejectedFolders;

    if (!only) {
      throw new Error(
        `There's no SKILL.md file in ${describeSourceLocation(discovery)}.`
      );
    }

    if (others.length === 0) {
      throw new Error(only.problem);
    }
  }

  return {
    repository,
    url,
    path,
    branch,
    rejectedFolders,
    skills: skills.map((skill) => ({
      ...skill,
      libraryStatus: libraryStatusOf(manifest, skill.name, skill.source),
    })),
  };
}
