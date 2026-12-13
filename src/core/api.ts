export type BuiltInTargetId =
  | "claude-code"
  | "codex"
  | "cursor"
  | "github-copilot"
  | "gemini-cli"
  | "antigravity"
  | "devin"
  | "opencode";

export interface TargetReference {
  id: BuiltInTargetId;
  name: string;
}

export interface TargetPause {
  kind: "skills-folder-clash";
  otherTargets: TargetReference[];
  sharedFolder: string;
  explanation: string;
}

interface TargetDetails extends TargetReference {
  skillsFolder: string;
  detected: boolean;
  sharedSkillsNote?: string;
}

export type Target =
  | (TargetDetails & {
      enabled: boolean;
      pause?: undefined;
    })
  | (TargetDetails & {
      enabled: false;
      pause: TargetPause;
    });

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
  overwriteUnmanagedSkillIn?: BuiltInTargetId[];
}

export interface LibrarySkill {
  name: string;
  description: string;
  source: SkillSource;
  activeTargets: Pick<Target, "id" | "name">[];
}

export interface UnmanagedSkill {
  name: string;
  folder: string;
  target: TargetReference;
}

export interface UnmanagedSkillReference {
  targetId: BuiltInTargetId;
  name: string;
}

export type SkillTargetChange =
  | { skillName: string; targetId: BuiltInTargetId; active: false }
  | {
      skillName: string;
      targetId: BuiltInTargetId;
      active: true;
      overwriteUnmanagedSkill?: boolean;
    };

export interface CoreEngine {
  listTargets(): Promise<Target[]>;
  setTargetEnabled(targetId: string, enabled: boolean): Promise<Target>;
  previewSkill(sourceInput: string): Promise<SkillPreview>;
  installSkill(request: InstallSkillRequest): Promise<LibrarySkill>;
  listLibrarySkills(): Promise<LibrarySkill[]>;
  setSkillActiveInTarget(change: SkillTargetChange): Promise<LibrarySkill>;
  removeSkillFromLibrary(skillName: string): Promise<void>;
  listUnmanagedSkills(): Promise<UnmanagedSkill[]>;
  openUnmanagedSkillFolder(skill: UnmanagedSkillReference): Promise<void>;
  removeUnmanagedSkill(skill: UnmanagedSkillReference): Promise<void>;
}
