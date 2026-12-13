import type { RejectedSkillFolder, SkillPreview, SourcePreview } from "../api";
import type { LibraryManifest } from "../library/library-manifest-file";
import { libraryStatusOf } from "../library/library-status";
import { inspectSkill } from "../skills/skill-inspector";
import {
  describeSourceLocation,
  type DiscoveredSkillFolder,
  type SourceDiscovery,
} from "./source-adapter";

type DiscoveredSkill = Omit<SkillPreview, "libraryStatus">;

type FolderInspection =
  | { valid: true; skill: DiscoveredSkill }
  | { valid: false; folder: RejectedSkillFolder };

function inspectFolder(folder: DiscoveredSkillFolder): FolderInspection {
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
  return { valid: true, skill: { ...inspection.skill, source: folder.source } };
}

function countNames(skills: DiscoveredSkill[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { name } of skills) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

function sharedNameProblem(name: string): string {
  return `Other folders in this Source also hold a Skill named ${name}, so loadout can't tell them apart. Link to the folder of the one you want instead.`;
}

export function previewDiscoveredSkills(
  { skillFolders, ...linked }: SourceDiscovery,
  manifest: LibraryManifest
): SourcePreview {
  const inspections = skillFolders.map(inspectFolder);
  const [onlyInspection, ...otherInspections] = inspections;
  if (!onlyInspection) {
    throw new Error(
      `There's no SKILL.md file in ${describeSourceLocation(linked)}.`
    );
  }
  if (otherInspections.length === 0 && !onlyInspection.valid) {
    throw new Error(onlyInspection.folder.problem);
  }
  const discovered = inspections.flatMap((inspection) =>
    inspection.valid ? [inspection.skill] : []
  );
  const nameCounts = countNames(discovered);
  const skills = discovered
    .filter(({ name }) => nameCounts.get(name) === 1)
    .map((skill) => ({
      ...skill,
      libraryStatus: libraryStatusOf(manifest, skill.name, skill.source),
    }));
  const rejectedFolders = [
    ...inspections.flatMap((inspection) =>
      inspection.valid ? [] : [inspection.folder]
    ),
    ...discovered
      .filter(({ name }) => nameCounts.get(name) !== 1)
      .map(({ name, source }) => ({
        path: source.path,
        problem: sharedNameProblem(name),
      })),
  ].toSorted((a, b) => (a.path < b.path ? -1 : 1));
  return { ...linked, skills, rejectedFolders };
}
