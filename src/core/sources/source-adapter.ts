import type {
  AvailableUpdate,
  LinkedSource,
  RejectedSkillFolder,
  SkillSource,
} from "../api";
import type { InspectedSkill } from "../skills/skill-inspector";

export { SourceUnavailableError } from "../api";

export interface SkillFile {
  path: string;
  content: Uint8Array;
  executable: boolean;
}

export interface SourceDiscovery extends LinkedSource {
  skills: (InspectedSkill & { source: SkillSource })[];
  rejectedFolders: RejectedSkillFolder[];
}

export class SourceNetworkError extends Error {}

export interface SourceUpdate extends Omit<AvailableUpdate, "compareUrl"> {
  treeSha: string;
}

/** Reads Sources for one operation. */
export interface SourceAdapter {
  /**
   * Who the Source sees asking, or an empty string for nobody in particular.
   */
  account(): Promise<string>;
  /** The page that compares the installed version with another one. */
  compareUrl?(source: SkillSource, commitSha: string): string;
  /**
   * Finds the Skills a link leads to, and the folders with a SKILL.md that
   * Loadout can't install.
   */
  discoverSkills(sourceInput: string): Promise<SourceDiscovery>;
  /**
   * Downloads a Skill's files exactly as they were at the given revision, so
   * the user gets what they reviewed. Each time a file arrives,
   * onFileDownloaded gets the number of files the Skill has in all.
   */
  fetchPreviewedRevision(
    source: SkillSource,
    onFileDownloaded?: (totalFiles: number) => void
  ): Promise<SkillFile[]>;
  /**
   * Starts a check of any number of Skills, so that those from one branch can
   * share a single look at it. The check returns undefined for a Skill whose
   * folder hasn't changed.
   */
  createUpdateCheck(): (
    source: SkillSource
  ) => Promise<SourceUpdate | undefined>;
}
