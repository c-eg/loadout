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
  kind: "skills-folder-clash" | "data-folder-clash" | "sandbox-folder-clash";
  otherTargets: TargetReference[];
  sharedFolder: string;
  explanation: string;
  explanationParts: Array<string | { path: string }>;
}

// Which Skills the user wants in a Target, including ones added later.
export type SkillChoice =
  | { kind: "every" }
  | { kind: "repositories"; repositories: string[] }
  | { kind: "picked" };

interface TargetDetails extends TargetReference {
  skillsFolder: string;
  detected: boolean;
  // Managed Skills Loadout records as placed in this Target, whatever their
  // copies look like now.
  managedSkillCount: number;
  // Absent until the user makes one.
  skillChoice?: SkillChoice;
  // Other AI tools that read this Skills Folder as well as their own.
  alsoReadBy?: TargetReference[];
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

export class PublicRepositoryNotFound extends Error {
  constructor(
    readonly repository: string,
    readonly signInAvailable: boolean
  ) {
    super(`There's no public GitHub repository at ${repository}.`);
  }
}

// Tells a folder as it was from the same folder after a change. The user agrees
// to replace what they were shown, so anything newer needs a new answer.
export type FolderVersion = string;

export interface InstallSkillRequest {
  source: SkillSource;
  targetIds: BuiltInTargetId[];
  // The Unmanaged Skills the user agreed to replace.
  replacing?: Partial<Record<BuiltInTargetId, FolderVersion>>;
}

export type InstallProgress =
  | { kind: "downloading"; skillIndex: number; downloadedFiles: number }
  | { kind: "placing" };

export type TargetCopyState = "synced" | "modified" | "missing";

export interface ActiveTarget extends TargetReference {
  // Loadout only looks inside enabled Targets.
  copy: TargetCopyState | "not-checked";
}

export type Appearance = "system" | "light" | "dark";

export function isAppearance(value: unknown): value is Appearance {
  return value === "system" || value === "light" || value === "dark";
}

interface UpdateCheckOutcomes {
  // Successfully checked Managed Skills, excluding unavailable Sources.
  checked: number;
  applied: number;
  available: number;
  unavailable: number;
  // Revisions at the start of this check, including unsuccessful attempts.
  skills: {
    name: string;
    source: SkillSource;
    availableCommitSha?: string;
    unavailableReason?: string;
  }[];
}

export interface CompletedUpdateCheck extends UpdateCheckOutcomes {
  kind: "completed";
  resumed?: boolean;
}

export type UpdateCheckResult = CompletedUpdateCheck | { kind: "skipped" };

export interface UpdateCheckInterruption extends UpdateCheckOutcomes {
  reason: "network" | "github" | "reserve" | "oversized" | "failed";
  retryAt: number;
  total: number;
  manual: boolean;
}

export type UpdateCheckState = {
  // When a check last covered the whole Library.
  lastCheckedAt?: number;
  // Set while every Skill in the Library is the newest one a check found.
  upToDate?: true;
} & UpdateCheckProgress;

export type UpdateCheckProgress =
  | { kind: "idle" | "running"; interruption?: UpdateCheckInterruption }
  | {
      kind: "waiting";
      reason: "github" | "reserve";
      retryAt: number;
      anonymous: boolean;
      interruption?: UpdateCheckInterruption;
    }
  | {
      kind: "waiting";
      reason: "cooldown";
      retryAt: number;
      interruption?: UpdateCheckInterruption;
    }
  | {
      kind: "waiting";
      reason: "network";
      retryAt: number;
      interruption: UpdateCheckInterruption;
    };

export interface WindowSettings {
  startWithWindows: boolean;
  minimiseToTray: boolean;
  closeToTray: boolean;
}

export interface UpdateSettings {
  frequency: "manual" | "6h" | "daily";
  autoApplyUpdates: boolean;
}

export interface AvailableUpdate {
  kind: "available";
  commitSha: string;
  compareUrl?: string;
}

export interface SkillUpdateRequest {
  skillName: string;
  commitSha: string;
  modifiedCopies?: Partial<Record<BuiltInTargetId, "skip" | "overwrite">>;
}

export interface LibrarySkill {
  update?: AvailableUpdate | { kind: "unavailable"; reason: string };
  name: string;
  description: string;
  source: SkillSource;
  activeTargets: ActiveTarget[];
}

export interface LibraryRemoval {
  keptModifiedCopies: TargetReference[];
}

export interface SetTargetEnabledOptions {
  // Refuses to disable without modifying saved choices if Managed Skills are
  // currently placed in the Target, returning its up-to-date state instead.
  onlyIfEmpty?: boolean;
}

export interface TargetCleanupRequest {
  targetId: BuiltInTargetId;
  // Disables the Target once its Synced copies are gone.
  disableTarget?: boolean;
  // When set, refuses to run unless the Target still holds this many Managed
  // Skills, so a stale confirmation dialog never cleans up unexpected copies.
  expectedManagedSkillCount?: number;
}

export interface TargetCleanup {
  target: Target;
  // Names of the Managed Skills no longer placed in the Target, whether their
  // copies were Synced and deleted or already Missing.
  removedSkills: string[];
  // Names of the Managed Skills whose Modified copies stayed in the Target.
  keptModifiedCopies: string[];
}

// What is already where Loadout would place a new copy of a Skill.
export type PlacementObstacle =
  | { kind: "unmanaged-skill" }
  // The user has to clear this one outside Loadout.
  | { kind: "blocked"; explanation: string };

export type PlacementConflict = {
  skillName: string;
  target: TargetReference;
} & (
  | { kind: "unmanaged-skill"; version: FolderVersion }
  | Extract<PlacementObstacle, { kind: "blocked" }>
);

export interface TurnOnSkillsRequest {
  targetId: BuiltInTargetId;
  skillNames: string[];
  // The Unmanaged Skills the user agreed to replace.
  replacing?: Array<{ skillName: string; version: FolderVersion }>;
}

export interface TurnOffSkillsRequest {
  targetId: BuiltInTargetId;
  skillNames: string[];
  // Also puts an earlier Skill Choice back. Null means there was none.
  previousChoice?: SkillChoice | null;
}

// The user decides about any Skill whose folder is already taken in the Target.
// The rest are turned on together or not at all.
export interface TurnedOnSkills {
  turnedOn: string[];
  leftAlone: PlacementConflict[];
}

export interface UnmanagedSkill {
  name: string;
  // The Skill name it stands in the way of, where that differs only in letter
  // case and the volume ignores it.
  placementName?: string;
  // Absent when its SKILL.md doesn't say.
  description?: string;
  folder: string;
  target: TargetReference;
}

export interface LibraryOverview {
  skills: LibrarySkill[];
  targets: Target[];
  unmanagedSkills: UnmanagedSkill[];
}

export interface UnmanagedSkillReference {
  targetId: BuiltInTargetId;
  name: string;
}

export interface TargetCopyReference {
  skillName: string;
  targetId: BuiltInTargetId;
}

export interface TargetCopyRestore extends TargetCopyReference {
  overwriteModifiedCopy?: boolean;
}

export type SkillTargetChange =
  | (TargetCopyReference & { active: false; deleteModifiedCopy?: boolean })
  | (TargetCopyReference & {
      active: true;
      // The Unmanaged Skill the user agreed to replace.
      replacing?: FolderVersion;
    });

// Anything but "changed" left the files in the way alone. The user has to choose
// what happens to them before the change can go ahead.
export type SkillTargetOutcome =
  | { kind: "changed"; skill: LibrarySkill }
  | { kind: "modified-copy" }
  | { kind: "unmanaged-skill"; version: FolderVersion };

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
  recordCheckAlerts(
    outcome: "manual" | "success" | "failure",
    pending: CompletedUpdateCheck["skills"]
  ): Promise<{ thirdFailure: boolean; newlyAvailable: number }>;
  prepareToQuit(): Promise<void>;
  listTargets(): Promise<Target[]>;
  openTargetSkillsFolder(targetId: BuiltInTargetId): Promise<void>;
  setTargetEnabled(
    targetId: string,
    enabled: boolean,
    options?: SetTargetEnabledOptions
  ): Promise<Target>;
  removeManagedSkillsFromTarget(
    request: TargetCleanupRequest
  ): Promise<TargetCleanup>;
  // Turns on the Skills the choice covers. Never turns one off.
  chooseTargetSkills(
    targetId: BuiltInTargetId,
    choice: SkillChoice
  ): Promise<TurnedOnSkills>;
  // Only for Skills added later. The ones already here stay as they are.
  saveSkillChoice(
    targetId: BuiltInTargetId,
    choice: SkillChoice
  ): Promise<void>;
  turnOnSkills(request: TurnOnSkillsRequest): Promise<TurnedOnSkills>;
  turnOffSkills(
    request: TurnOffSkillsRequest
  ): Promise<Pick<TargetCleanup, "keptModifiedCopies">>;
  previewSource(sourceInput: string): Promise<SourcePreview>;
  installSkills(
    requests: InstallSkillRequest[],
    onProgress?: (progress: InstallProgress) => void
  ): Promise<LibrarySkill[]>;
  getAppearance(): Promise<Appearance>;
  setAppearance(appearance: Appearance): Promise<void>;
  getWindowSettings(): Promise<WindowSettings>;
  setWindowSettings(settings: WindowSettings): Promise<void>;
  getUpdateSettings(): Promise<UpdateSettings>;
  setUpdateSettings(settings: UpdateSettings): Promise<void>;
  getUpdateCheckState(): Promise<UpdateCheckState>;
  checkForUpdates(): Promise<UpdateCheckResult>;
  checkForUpdatesIfDue(): Promise<UpdateCheckResult>;
  openSkillSource(skillName: string): Promise<void>;
  openSkillChanges(skillName: string, commitSha: string): Promise<void>;
  updateSkills(requests: SkillUpdateRequest[]): Promise<void>;
  getLibraryOverview(): Promise<LibraryOverview>;
  listLibrarySkills(): Promise<LibrarySkill[]>;
  setSkillActiveInTarget(
    change: SkillTargetChange
  ): Promise<SkillTargetOutcome>;
  removeSkillFromLibrary(skillName: string): Promise<LibraryRemoval>;
  restoreTargetCopy(restore: TargetCopyRestore): Promise<LibrarySkill>;
  stopManagingTargetCopy(copy: TargetCopyReference): Promise<LibrarySkill>;
  findPlacementConflicts(
    skillNames: string[],
    targetIds: BuiltInTargetId[]
  ): Promise<PlacementConflict[]>;
  openUnmanagedSkillFolder(skill: UnmanagedSkillReference): Promise<void>;
  removeUnmanagedSkill(skill: UnmanagedSkillReference): Promise<void>;
}
