import type { LinkedSource, SkillSource } from "../api";

export interface SkillFile {
  path: string;
  content: Uint8Array;
  executable: boolean;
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
  return path === "" ? repository : `the ${path} folder of ${repository}`;
}

export function skillFolderNameOf({ path }: SkillSource): string | undefined {
  return path === "" ? undefined : path.split("/").at(-1);
}

export interface SourceAdapter {
  discoverSkills(sourceInput: string): Promise<SourceDiscovery>;
  fetchPinned(source: SkillSource): Promise<SkillFile[]>;
}
