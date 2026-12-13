import type { RejectedSkillFolder, SkillPreview, SourcePreview } from "../api";
import type { LibraryManifest } from "../library/library-manifest-file";
import { libraryStatusOf } from "../library/library-status";
import { inspectSkill } from "../skills/skill-inspector";
import {
  describeSourceLocation,
  type DiscoveredSkillFolder,
  type SourceDiscovery,
} from "./source-adapter";

type FolderInspection =
  | { valid: true; skill: SkillPreview }
  | { valid: false; folder: RejectedSkillFolder };

function inspectFolder(
  folder: DiscoveredSkillFolder,
  manifest: LibraryManifest
): FolderInspection {
  if (!folder.supported) {
    return {
      valid: false,
      folder: { path: folder.path, problem: folder.problem },
    };
  }
  const inspection = inspectSkill(folder.paths, folder.entryPoint);
  if (!inspection.valid) {
    return {
      valid: false,
      folder: { path: folder.source.path, problem: inspection.problem },
    };
  }
  return {
    valid: true,
    skill: {
      ...inspection.skill,
      source: folder.source,
      libraryStatus: libraryStatusOf(
        manifest,
        inspection.skill.name,
        folder.source
      ),
    },
  };
}

export function previewDiscoveredSkills(
  { skillFolders, ...linked }: SourceDiscovery,
  manifest: LibraryManifest
): SourcePreview {
  const inspections = skillFolders.map((folder) =>
    inspectFolder(folder, manifest)
  );
  const [onlyInspection, ...otherInspections] = inspections;
  if (!onlyInspection) {
    throw new Error(
      `There's no SKILL.md file in ${describeSourceLocation(linked)}.`
    );
  }
  if (otherInspections.length === 0 && !onlyInspection.valid) {
    throw new Error(onlyInspection.folder.problem);
  }
  return {
    ...linked,
    skills: inspections.flatMap((inspection) =>
      inspection.valid ? [inspection.skill] : []
    ),
    rejectedFolders: inspections
      .flatMap((inspection) => (inspection.valid ? [] : [inspection.folder]))
      .toSorted((a, b) => (a.path < b.path ? -1 : 1)),
  };
}
