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
  /** False for a link to a folder or a SKILL.md, even one at the root. */
  wholeRepository: boolean;
  skills: Array<InspectedSkill & { source: SkillSource }>;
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
  compareUrl?(source: SkillSource, commitSha: string): string;
  discoverSkills(sourceInput: string): Promise<SourceDiscovery>;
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
