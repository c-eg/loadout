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

export interface SourceUpdate extends AvailableUpdate {
  treeSha: string;
}

export interface SourceAdapter {
  discoverSkills(sourceInput: string): Promise<SourceDiscovery>;
  fetchPreviewedRevision(source: SkillSource): Promise<SkillFile[]>;
  createUpdateCheck(): (
    source: SkillSource
  ) => Promise<SourceUpdate | undefined>;
}
