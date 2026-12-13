export type BuiltInTargetId =
  | "claude-code"
  | "codex"
  | "cursor"
  | "github-copilot"
  | "gemini-cli"
  | "antigravity"
  | "devin"
  | "opencode";

export interface Target {
  id: BuiltInTargetId;
  name: string;
  skillsFolder: string;
  detected: boolean;
  enabled: boolean;
  sharedSkillsNote?: string;
}

export interface SkillSource {
  repository: string;
  url: string;
  branch: string;
  commitSha: string;
  treeSha: string;
}

export interface SkillPreview {
  name: string;
  description: string;
  files: string[];
  scriptFiles: string[];
  source: SkillSource;
}

export interface InstallSkillRequest {
  source: SkillSource;
  targetIds: BuiltInTargetId[];
}

export interface LibrarySkill {
  name: string;
  description: string;
  source: SkillSource;
  activeTargets: Pick<Target, "id" | "name">[];
}

export interface CoreEngine {
  listTargets(): Promise<Target[]>;
  setTargetEnabled(targetId: string, enabled: boolean): Promise<Target>;
  previewSkill(sourceInput: string): Promise<SkillPreview>;
  installSkill(request: InstallSkillRequest): Promise<LibrarySkill>;
  listLibrarySkills(): Promise<LibrarySkill[]>;
}
