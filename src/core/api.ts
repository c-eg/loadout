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

export interface LinkedSource {
  repository: string;
  url: string;
  path: string;
  branch: string;
}

export interface SkillSource extends LinkedSource {
  commitSha: string;
  treeSha: string;
}

export type LibraryStatus =
  | { kind: "not-in-library" }
  | { kind: "already-in-library" }
  | { kind: "name-conflict"; explanation: string };

export interface SkillPreview {
  name: string;
  description: string;
  files: string[];
  scriptFiles: string[];
  source: SkillSource;
  libraryStatus: LibraryStatus;
}

export interface RejectedSkillFolder {
  path: string;
  problem: string;
}

export interface SourcePreview extends LinkedSource {
  skills: SkillPreview[];
  rejectedFolders: RejectedSkillFolder[];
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

export interface UnmanagedCollision {
  skillName: string;
  target: TargetReference;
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

export type GitHubStatus =
  | { kind: "signed-out" }
  | { kind: "expired" }
  | { kind: "denied" }
  | { kind: "reauthorize" }
  | { kind: "storage-error"; message: string }
  | { kind: "pending"; userCode: string; retryAfterMs: number }
  | { kind: "signed-in"; login: string; expiresAt?: number }
  | { kind: "unavailable"; message: string };

export interface GitHubAccount {
  getGitHubStatus(): Promise<GitHubStatus>;
  startGitHubSignIn(): Promise<GitHubStatus>;
  pollGitHubSignIn(): Promise<GitHubStatus>;
  cancelGitHubSignIn(): Promise<void>;
  signOutOfGitHub(): Promise<void>;
}

export interface CoreEngine extends GitHubAccount {
  listTargets(): Promise<Target[]>;
  setTargetEnabled(targetId: string, enabled: boolean): Promise<Target>;
  previewSource(sourceInput: string): Promise<SourcePreview>;
  installSkills(requests: InstallSkillRequest[]): Promise<LibrarySkill[]>;
  checkSkillForUpdate(skillName: string): Promise<boolean>;
  listLibrarySkills(): Promise<LibrarySkill[]>;
  setSkillActiveInTarget(change: SkillTargetChange): Promise<LibrarySkill>;
  removeSkillFromLibrary(skillName: string): Promise<void>;
  findUnmanagedCollisions(
    skillNames: string[],
    targetIds: BuiltInTargetId[]
  ): Promise<UnmanagedCollision[]>;
  listUnmanagedSkills(): Promise<UnmanagedSkill[]>;
  openUnmanagedSkillFolder(skill: UnmanagedSkillReference): Promise<void>;
  removeUnmanagedSkill(skill: UnmanagedSkillReference): Promise<void>;
}
