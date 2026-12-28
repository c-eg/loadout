import type { GitHubConnection } from "./api-github";

export * from "./api-github";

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

interface TargetDetails extends TargetReference {
  skillsFolder: string;
  detected: boolean;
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

// Tells what the user was asked about from anything newer. They agree to lose a
// folder as it was then and, if a Library copy takes its place, to get the
// version the Library had then. A change to either needs a new answer.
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

// Counts one Skill's files at a time. How many it has is only known once the
// first arrives.
export type UpdateProgress =
  | {
      kind: "downloading";
      skillIndex: number;
      downloadedFiles: number;
      totalFiles?: number;
    }
  | { kind: "placing" };

export type TargetCopyState = "synced" | "modified" | "missing";

export interface ActiveTarget extends TargetReference {
  // Loadout only looks inside enabled Targets.
  copy: TargetCopyState | "not-checked";
  // What the user would agree to lose. Only for a Modified copy, and absent if
  // Loadout can't read all of it.
  version?: FolderVersion;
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

// No check ran for whoever asked. "joined" means a manual check answers for it.
// The state is absent if Loadout can't tell.
export interface SkippedUpdateCheck {
  kind: "skipped";
  reason: "waiting" | "not-due" | "no-skills" | "joined" | "closing";
  state?: UpdateCheckState;
}

export type UpdateCheckResult = CompletedUpdateCheck | SkippedUpdateCheck;

// A check that stopped partway. The state says how far it got and when to try
// again. It is absent if Loadout can't tell.
export interface UpdateCheckFailure {
  kind: "error";
  message: string;
  state?: UpdateCheckState;
}

export class UpdateCheckError extends Error {
  constructor(
    message: string,
    readonly state: UpdateCheckState | undefined,
    cause: unknown
  ) {
    super(message, { cause });
  }
}

export interface CheckReport {
  // Who asked for it. "both" if someone joined a scheduled check by hand.
  trigger: "scheduled" | "manual" | "both";
  result: CompletedUpdateCheck | UpdateCheckFailure;
  // Whether the user is about to see what it found outside Loadout's window.
  shown: boolean;
}

export interface UpdateCheckInterruption extends UpdateCheckOutcomes {
  reason:
    | "network"
    | "github"
    | "reserve"
    | "oversized"
    // Loadout couldn't use the GitHub CLI connection any more.
    | "connection"
    | "failed";
  retryAt: number;
  total: number;
  manual: boolean;
}

export type UpdateCheckState = {
  // When a check last covered the whole Library.
  lastCheckedAt?: number;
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

export interface UnavailableUpdate {
  kind: "unavailable";
  reason: string;
  // Where the user can give GitHub CLI access, if that is what it needs.
  ssoUrl?: string;
}

export interface SkillUpdateRequest {
  skillName: string;
  commitSha: string;
  // What the user decided about its Modified copies. Keeping one stops managing
  // it. Replacing one covers only the version they saw.
  edits?: {
    answer: "keep" | "replace";
    copies: { targetId: BuiltInTargetId; version?: FolderVersion }[];
  };
}

// The Skills are updated together, with their copies, or not at all.
export type SkillUpdateOutcome =
  // Some have edits the user hasn't decided about, so none were.
  | { kind: "undecided" }
  | {
      kind: "updated";
      // No longer managed, because the user kept the edits there.
      keptModifiedCopies: TargetReference[];
    };

export interface LibrarySkill {
  update?: AvailableUpdate | UnavailableUpdate;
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
  // When set, refuses to run unless exactly these Skills are still on in the
  // Target, so a stale confirmation dialog never cleans up unexpected copies.
  expectedSkills?: string[];
}

export interface TargetCleanup {
  target: Target;
  // Names of the Managed Skills whose Synced copies were deleted. Missing ones
  // only come off the record.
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

// What is left of a copy that Loadout replaced, because something saved to it,
// or held on to it, just as Loadout deleted it.
export interface LeftoverFiles {
  skillName: string;
  target: TargetReference;
  folder: string;
}

export interface LibraryOverview {
  skills: LibrarySkill[];
  targets: Target[];
  unmanagedSkills: UnmanagedSkill[];
  // Where Loadout couldn't look just now, so nobody knows about those. All of
  // an AI tool's folder, or one in it.
  unseen?: { targetId: BuiltInTargetId; skillName?: string }[];
  // Set while every Skill is the newest one the last check found.
  upToDate?: true;
  leftovers?: LeftoverFiles[];
  // Set while Loadout can't bring some copies up to date with the Library, such
  // as in an AI tool that came back. They stay as they were placed.
  outdated?: true;
  // What happened to the user's files since Loadout opened, such as a save that
  // was lost, whatever they were doing.
  warnings?: string[];
}

export interface UnmanagedSkillReference {
  targetId: BuiltInTargetId;
  name: string;
}

export interface UnmanagedSkillRemoval extends UnmanagedSkillReference {
  // Nothing is deleted without the version the user agreed to.
  agreedVersion?: FolderVersion;
}

export type UnmanagedSkillRemovalOutcome =
  { kind: "removed" } | { kind: "unmanaged-skill"; version: FolderVersion };

export interface TargetCopyReference {
  skillName: string;
  targetId: BuiltInTargetId;
}

export interface TargetCopyRestore extends TargetCopyReference {
  // The Modified copy the user agreed to replace.
  agreedVersion?: FolderVersion;
}

export interface SkillTargetChange extends TargetCopyReference {
  active: boolean;
  // What the user agreed to lose there. That is an Unmanaged Skill when turning
  // this one on, and a Modified copy when turning it off.
  agreedVersion?: FolderVersion;
}

// Anything but "changed" left the files in the way alone. The user has to choose
// what happens to them before the change can go ahead.
export type SkillTargetOutcome =
  | { kind: "changed"; skill: LibrarySkill }
  | { kind: "modified-copy"; version: FolderVersion }
  | { kind: "unmanaged-skill"; version: FolderVersion };

// The user can undo their changes, or delete the copy, before Loadout gets to it.
// Then there is nothing left to replace.
export type TargetCopyRestoreOutcome =
  | { kind: "changed"; skill: LibrarySkill; replaced: boolean }
  | Exclude<SkillTargetOutcome, { kind: "changed" }>;

export interface SkillTargetsChange {
  skillName: string;
  targetIds: BuiltInTargetId[];
  active: boolean;
}

// Copies are placed together or not at all. Whatever needs its own answer is
// left alone.
export interface SkillTargetsOutcome {
  changed: BuiltInTargetId[];
  leftAlone: (
    | PlacementConflict
    | { kind: "modified-copy"; skillName: string; target: TargetReference }
  )[];
}

export interface CoreEngine extends GitHubConnection {
  // Only opens pages on GitHub.
  openGitHubPage(url: string): Promise<void>;
  // Says which reminders the user hasn't had yet.
  recordCheckAlerts(
    report: CheckReport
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
  updateSkills(
    requests: SkillUpdateRequest[],
    onProgress?: (progress: UpdateProgress) => void
  ): Promise<SkillUpdateOutcome>;
  getLibraryOverview(): Promise<LibraryOverview>;
  listLibrarySkills(): Promise<LibrarySkill[]>;
  setSkillActiveInTarget(
    change: SkillTargetChange
  ): Promise<SkillTargetOutcome>;
  setSkillActiveInTargets(
    change: SkillTargetsChange
  ): Promise<SkillTargetsOutcome>;
  // Refuses if it would delete a copy anywhere but in the Targets expected.
  removeSkillFromLibrary(
    skillName: string,
    expectedTargetIds?: BuiltInTargetId[]
  ): Promise<LibraryRemoval>;
  restoreTargetCopy(
    restore: TargetCopyRestore
  ): Promise<TargetCopyRestoreOutcome>;
  stopManagingTargetCopy(copy: TargetCopyReference): Promise<LibrarySkill>;
  findPlacementConflicts(
    skillNames: string[],
    targetIds: BuiltInTargetId[]
  ): Promise<PlacementConflict[]>;
  openUnmanagedSkillFolder(skill: UnmanagedSkillReference): Promise<void>;
  removeUnmanagedSkill(
    removal: UnmanagedSkillRemoval
  ): Promise<UnmanagedSkillRemovalOutcome>;
}
