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

export interface CoreEngine {
  listTargets(): Promise<Target[]>;
  setTargetEnabled(targetId: string, enabled: boolean): Promise<Target>;
}
