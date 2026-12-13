import type { SkillSource } from "../api";

export interface SkillFile {
  path: string;
  content: Uint8Array;
  executable: boolean;
}

export interface FetchedSkill {
  source: SkillSource;
  files: SkillFile[];
}

export interface SourceAdapter {
  fetchLatest(sourceInput: string): Promise<FetchedSkill>;
  fetchPinned(source: SkillSource): Promise<SkillFile[]>;
}
