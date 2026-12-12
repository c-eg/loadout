export type BuiltInTargetId =
  | "claude-code"
  | "codex"
  | "cursor"
  | "github-copilot"
  | "gemini-cli"
  | "antigravity"
  | "devin"
  | "opencode";

export interface BuiltInTarget {
  kind: "built-in";
  id: BuiltInTargetId;
  name: string;
  skillsDir: string;
  detected: boolean;
  enabled: boolean;
  sharedSkillsNote?: string;
}

export interface CustomTarget {
  kind: "custom";
  id: string;
  name: string;
  skillsDir: string;
  enabled: boolean;
}

export type Target = BuiltInTarget | CustomTarget;

export interface NewCustomTarget {
  name: string;
  skillsDir: string;
}

export interface CustomTargetProblem {
  field: keyof NewCustomTarget;
  message: string;
}

export type AddCustomTargetResult =
  | { status: "added"; target: CustomTarget }
  | { status: "invalid"; problems: CustomTargetProblem[] };

export interface CoreEngine {
  listTargets(): Promise<Target[]>;
  setTargetEnabled(targetId: string, enabled: boolean): Promise<Target>;
  addCustomTarget(details: NewCustomTarget): Promise<AddCustomTargetResult>;
  removeCustomTarget(targetId: string): Promise<void>;
}
