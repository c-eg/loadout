import type { GitHubConnection } from "./api-github";
import type {
  AvailableUpdate,
  CheckReport,
  SkillUpdateOutcome,
  SkillUpdateRequest,
  UnavailableUpdate,
  UpdateCheckResult,
  UpdateCheckState,
  UpdateProgress,
  UpdateSettings,
} from "./api-updates";

export * from "./api-github";
export * from "./api-updates";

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
  /** Other AI tools that read this Skills Folder as well as their own. */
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

/**
 * Identifies what the user was asked about, to tell it from anything newer. The
 * user agrees to lose a folder as it was then and, if a Library copy takes its
 * place, to get the version the Library had then. A change to either needs a
 * new answer.
 */
export type FolderVersion = string;

export interface InstallSkillRequest {
  source: SkillSource;
  targetIds: BuiltInTargetId[];
  /** The Unmanaged Skills the user agreed to replace. */
  replacing?: Partial<Record<BuiltInTargetId, FolderVersion>>;
}

export type InstallProgress =
  | { kind: "downloading"; skillIndex: number; downloadedFiles: number }
  | { kind: "placing" };

export type TargetCopyState = "synced" | "modified" | "missing";

export interface ActiveTarget extends TargetReference {
  /** Loadout only looks inside enabled Targets. */
  copy: TargetCopyState | "not-checked";
  /**
   * What the user would agree to lose. Only for a Modified copy, and absent if
   * Loadout can't read all of it.
   */
  version?: FolderVersion;
}

export type Appearance = "system" | "light" | "dark";

export function isAppearance(value: unknown): value is Appearance {
  return value === "system" || value === "light" || value === "dark";
}

export interface WindowSettings {
  startWithWindows: boolean;
  minimiseToTray: boolean;
  closeToTray: boolean;
}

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
  /**
   * Refuses to disable without modifying saved choices if Managed Skills are
   * currently placed in the Target, returning its up-to-date state instead.
   */
  onlyIfEmpty?: boolean;
}

export interface TargetCleanupRequest {
  targetId: BuiltInTargetId;
  disableTarget?: boolean;
  /**
   * When set, refuses to run unless exactly these Skills are still on in the
   * Target, so a stale confirmation dialog never cleans up unexpected copies.
   */
  expectedSkills?: string[];
}

export interface TargetCleanup {
  target: Target;
  /**
   * Names of the Managed Skills whose Synced copies were deleted. Missing ones
   * only come off the record.
   */
  removedSkills: string[];
  keptModifiedCopies: string[];
}

/**
 * What stops Loadout from placing a new copy of a Skill. Loadout can't get past
 * a "blocked" one: either the user has to clear what is there themselves, or
 * the AI tool keeps that name for its own use.
 */
export type PlacementObstacle =
  { kind: "unmanaged-skill" } | { kind: "blocked"; explanation: string };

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
  /** The Unmanaged Skills the user agreed to replace. */
  replacing?: Array<{ skillName: string; version: FolderVersion }>;
}

export interface TurnOffSkillsRequest {
  targetId: BuiltInTargetId;
  skillNames: string[];
}

/**
 * The user decides about any Skill whose folder is already taken in the Target.
 * The rest are turned on together or not at all. Any that were on already are
 * in neither list.
 */
export interface TurnedOnSkills {
  turnedOn: string[];
  leftAlone: PlacementConflict[];
}

export interface UnmanagedSkill {
  name: string;
  /**
   * The Skill name this folder stands in the way of, where that differs only in
   * letter case and the volume ignores it.
   */
  placementName?: string;
  description?: string;
  folder: string;
  target: TargetReference;
}

/**
 * What is left of a copy that Loadout replaced, because something saved to it,
 * or held on to it, just as Loadout deleted it.
 */
export interface LeftoverFiles {
  skillName: string;
  target: TargetReference;
  folder: string;
}

/**
 * What the last full search of a repository found. That is one of everything on
 * its default branch, so a link to a folder or a SKILL.md isn't one.
 */
export interface FullSearch {
  /** As GitHub spells it, which can differ from a Source in letter case. */
  repository: string;
  /** Each usable Skill once, including those already in the Library. */
  skillNames: string[];
}

export interface LibraryOverview {
  skills: LibrarySkill[];
  targets: Target[];
  unmanagedSkills: UnmanagedSkill[];
  /**
   * Where Loadout couldn't look just now, so nobody knows whether there are
   * Unmanaged Skills. All of an AI tool's folder, or one in it.
   */
  unseen?: Array<{ targetId: BuiltInTargetId; skillName?: string }>;
  /** Set while every Skill is the newest one the last check found. */
  upToDate?: true;
  /**
   * Only for repositories in the Library. One is absent until a full search of
   * it succeeds.
   */
  fullSearches?: FullSearch[];
  leftovers?: LeftoverFiles[];
  /**
   * Set while Loadout can't bring some copies up to date with the Library, such
   * as in an AI tool that came back. Those copies stay as they were placed.
   */
  outdated?: true;
  /** All AI tools default to off because the saved choices were damaged. */
  targetSettingsDamaged?: true;
  /**
   * What happened to the user's files since Loadout opened, such as a save that
   * was lost, whatever they were doing.
   */
  warnings?: string[];
}

export interface UnmanagedSkillReference {
  targetId: BuiltInTargetId;
  name: string;
}

export interface UnmanagedSkillRemoval extends UnmanagedSkillReference {
  /** Nothing is deleted without the version the user agreed to. */
  agreedVersion?: FolderVersion;
}

export type UnmanagedSkillRemovalOutcome =
  { kind: "removed" } | { kind: "unmanaged-skill"; version: FolderVersion };

export interface TargetCopyReference {
  skillName: string;
  targetId: BuiltInTargetId;
}

export interface TargetCopyRestore extends TargetCopyReference {
  agreedVersion?: FolderVersion;
}

export interface SkillTargetChange extends TargetCopyReference {
  active: boolean;
  /**
   * What the user agreed to lose there. That is an Unmanaged Skill when turning
   * this one on, and a Modified copy when turning it off.
   */
  agreedVersion?: FolderVersion;
}

/**
 * Anything but "changed" left the files in the way alone. The user has to
 * choose what happens to them before the change can go ahead.
 */
export type SkillTargetOutcome =
  | { kind: "changed"; skill: LibrarySkill }
  | { kind: "modified-copy"; version: FolderVersion }
  | { kind: "unmanaged-skill"; version: FolderVersion };

/**
 * The user can undo their changes, or delete the copy, before Loadout gets to
 * it. Then there is nothing left to replace.
 */
export type TargetCopyRestoreOutcome =
  | { kind: "changed"; skill: LibrarySkill; replaced: boolean }
  | Exclude<SkillTargetOutcome, { kind: "changed" }>;

export interface SkillTargetsChange {
  skillName: string;
  targetIds: BuiltInTargetId[];
  active: boolean;
}

/**
 * Copies are placed together or not at all. Whatever is "blocked" or needs its
 * own answer is left alone.
 */
export interface SkillTargetsOutcome {
  changed: BuiltInTargetId[];
  leftAlone: Array<
    | PlacementConflict
    | { kind: "modified-copy"; skillName: string; target: TargetReference }
  >;
}

export interface CoreEngine extends GitHubConnection {
  /** Refuses any page that isn't on GitHub or the GitHub CLI site. */
  openGitHubPage(url: string): Promise<void>;
  /**
   * Records how a check went, and says which reminders the user hasn't had yet,
   * even across restarts. thirdFailure is only true for the third scheduled
   * check in a row to fail or find every Source unavailable. newlyAvailable
   * counts versions not announced before, and is 0 unless the report is shown.
   */
  recordCheckAlerts(
    report: CheckReport
  ): Promise<{ thirdFailure: boolean; newlyAvailable: number }>;
  /**
   * Waits for updates and Library changes under way, so that closing Loadout
   * doesn't cut them short. No update starts after this. Installs still
   * downloading and unrelated Source checks aren't waited for.
   */
  prepareToQuit(): Promise<void>;
  /**
   * Tries to bring outdated copies in enabled Targets up to date first, like
   * getLibraryOverview.
   */
  listTargets(): Promise<Target[]>;
  openDataFolder(): Promise<void>;
  openTargetSkillsFolder(targetId: BuiltInTargetId): Promise<void>;
  /**
   * Enabling also brings outdated copies there up to date where it can, and is
   * undone if that fails. Disabling leaves the copies where they are. Refuses
   * for a Paused Target, or to enable one that isn't detected.
   */
  setTargetEnabled(
    targetId: string,
    enabled: boolean,
    options?: SetTargetEnabledOptions
  ): Promise<Target>;
  /**
   * Turns off the Managed Skills in a Target, except those with Modified
   * copies. Those stay on record, so they are still protected if the Target is
   * enabled again.
   */
  removeManagedSkillsFromTarget(
    request: TargetCleanupRequest
  ): Promise<TargetCleanup>;
  turnOnSkills(request: TurnOnSkillsRequest): Promise<TurnedOnSkills>;
  /**
   * Skills with Modified copies stay on, so the user doesn't lose their edits.
   */
  turnOffSkills(
    request: TurnOffSkillsRequest
  ): Promise<Pick<TargetCleanup, "keptModifiedCopies">>;
  /**
   * Takes a GitHub repository link or its owner/repo shorthand, or a link to a
   * folder or SKILL.md on the default branch.
   */
  previewSource(sourceInput: string): Promise<SourcePreview>;
  /**
   * Downloads Skills, then adds them to the Library and their Targets together
   * or not at all. Refuses if what is in the way of a copy isn't just what the
   * user agreed to replace.
   */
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
  /**
   * Checks the Managed Skills for new versions, or joins a check under way.
   * Installs what it finds if the user turned on automatic updates. Throws an
   * UpdateCheckError if the check fails. One cut short because Loadout is
   * closing returns "skipped" instead.
   */
  checkForUpdates(): Promise<UpdateCheckResult>;
  /**
   * The user's chosen frequency sets the schedule. Loadout retries sooner if a
   * scheduled check failed or every Source was unavailable.
   */
  checkForUpdatesIfDue(): Promise<UpdateCheckResult>;
  openSkillSource(skillName: string): Promise<void>;
  /**
   * Refuses any version other than the one currently offered for this Skill.
   */
  openSkillChanges(skillName: string, commitSha: string): Promise<void>;
  /**
   * Updates Skills and their copies to the versions currently offered for them.
   * Looks for edits the user hasn't decided about before downloading, because
   * it is better to ask then than afterwards.
   */
  updateSkills(
    requests: SkillUpdateRequest[],
    onProgress?: (progress: UpdateProgress) => void
  ): Promise<SkillUpdateOutcome>;
  /**
   * Reads everything Loadout shows about the Library at once, so that its parts
   * agree. Tries to bring outdated copies in enabled Targets up to date first.
   */
  getLibraryOverview(): Promise<LibraryOverview>;
  /**
   * Tries to bring outdated copies in enabled Targets up to date first, like
   * getLibraryOverview.
   */
  listLibrarySkills(): Promise<LibrarySkill[]>;
  /** Throws if a "blocked" obstacle is in the way. */
  setSkillActiveInTarget(
    change: SkillTargetChange
  ): Promise<SkillTargetOutcome>;
  setSkillActiveInTargets(
    change: SkillTargetsChange
  ): Promise<SkillTargetsOutcome>;
  /**
   * Removes a Skill from the Library and deletes its copies in enabled Targets.
   * Modified copies stay, but Loadout stops managing them. Refuses if it would
   * delete a copy anywhere but in the Targets expected.
   */
  removeSkillFromLibrary(
    skillName: string,
    expectedTargetIds?: BuiltInTargetId[]
  ): Promise<LibraryRemoval>;
  restoreTargetCopy(
    restore: TargetCopyRestore
  ): Promise<TargetCopyRestoreOutcome>;
  /**
   * Stops managing a Modified copy and leaves its files where they are. A copy
   * whose edits are gone stays managed.
   */
  stopManagingTargetCopy(copy: TargetCopyReference): Promise<LibrarySkill>;
  /**
   * The Skills don't have to be in the Library yet. Leaves out Targets that
   * aren't enabled.
   */
  findPlacementConflicts(
    skillNames: string[],
    targetIds: BuiltInTargetId[]
  ): Promise<PlacementConflict[]>;
  openUnmanagedSkillFolder(skill: UnmanagedSkillReference): Promise<void>;
  removeUnmanagedSkill(
    removal: UnmanagedSkillRemoval
  ): Promise<UnmanagedSkillRemovalOutcome>;
}
