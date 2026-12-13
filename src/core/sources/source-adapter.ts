import type { SkillSource, SkillSourceRef } from "../api";

export interface SkillFile {
  path: string;
  content: Uint8Array;
  executable: boolean;
}

export interface LinkedSource {
  repository: string;
  url: string;
  path: string;
  ref: SkillSourceRef;
}

export type DiscoveredSkillFolder =
  | {
      supported: true;
      source: SkillSource;
      paths: string[];
      entryPoint: Uint8Array;
    }
  | { supported: false; path: string; problem: string };

export interface SourceDiscovery extends LinkedSource {
  skillFolders: DiscoveredSkillFolder[];
}

export function describeSourceLocation({
  repository,
  path,
}: Pick<LinkedSource, "repository" | "path">): string {
  return path === "" ? repository : `${repository}/${path}`;
}

export interface SourceAdapter {
  discoverSkills(sourceInput: string): Promise<SourceDiscovery>;
  fetchPinned(source: SkillSource): Promise<SkillFile[]>;
}
