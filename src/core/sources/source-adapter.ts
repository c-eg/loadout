import type {
  AvailableUpdate,
  LinkedSource,
  RejectedSkillFolder,
  SkillSource,
} from "../api";
import type { InspectedSkill } from "../skills/skill-inspector";

export interface SkillFile {
  path: string;
  content: Uint8Array;
  executable: boolean;
}

export interface SourceDiscovery extends LinkedSource {
  skills: (InspectedSkill & { source: SkillSource })[];
  rejectedFolders: RejectedSkillFolder[];
}

export class SourceUnavailableError extends Error {}
export class SourceNetworkError extends Error {}

export interface SourceUpdate extends Omit<AvailableUpdate, "compareUrl"> {
  treeSha: string;
}

export interface SourceAdapter {
  compareUrl?(source: SkillSource, commitSha: string): string;
  discoverSkills(sourceInput: string): Promise<SourceDiscovery>;
  fetchPreviewedRevision(
    source: SkillSource,
    onFileDownloaded?: () => void
  ): Promise<SkillFile[]>;
  createUpdateCheck(): (
    source: SkillSource
  ) => Promise<SourceUpdate | undefined>;
}
