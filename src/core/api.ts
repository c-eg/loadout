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

/**
 * How far updateSkills has got. Counts one Skill's files at a time. How many a
 * Skill has is only known once the first arrives.
 */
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
  /**
   * Whether the copy is still as Loadout placed it. Loadout only looks inside
   * enabled Targets.
   */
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

interface UpdateCheckOutcomes {
  /** Successfully checked Managed Skills, excluding unavailable Sources. */
  checked: number;
  applied: number;
  available: number;
  unavailable: number;
  /**
   * Revisions at the start of a completed check, including unsuccessful
   * attempts. For an interrupted check, the list reflects the Library as it is
   * now.
   */
  skills: {
    name: string;
    source: SkillSource;
    availableCommitSha?: string;
    unavailableReason?: string;
  }[];
}

export interface CompletedUpdateCheck extends UpdateCheckOutcomes {
  kind: "completed";
}

/**
 * No check ran for whoever asked, or Loadout started closing before one could
 * finish. "joined" means a manual check answers for a scheduled one. The state
 * is absent if Loadout can't tell.
 */
export interface SkippedUpdateCheck {
  kind: "skipped";
  reason: "waiting" | "not-due" | "no-skills" | "joined" | "closing";
  state?: UpdateCheckState;
}

export type UpdateCheckResult = CompletedUpdateCheck | SkippedUpdateCheck;

/**
 * A check that failed. The state can say how far it got and when to try again,
 * and is absent if Loadout can't tell.
 */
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
  /**
   * Who asked for the check. "both" if someone joined a scheduled check by
   * hand.
   */
  trigger: "scheduled" | "manual" | "both";
  result: CompletedUpdateCheck | UpdateCheckFailure;
  /**
   * Whether to announce available updates outside Loadout's window. They then
   * count as announced, so later scheduled checks don't repeat them.
   */
  shown: boolean;
}

export interface UpdateCheckInterruption extends UpdateCheckOutcomes {
  /**
   * What stopped the check. "connection" means Loadout couldn't use the GitHub
   * CLI connection any more.
   */
  reason:
    "network" | "github" | "reserve" | "oversized" | "connection" | "failed";
  retryAt: number;
  total: number;
  manual: boolean;
}

export type UpdateCheckState = {
  /** When a check last covered the whole Library. */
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
  /**
   * Where the user can give GitHub CLI access, if that is what the Source
   * needs.
   */
  ssoUrl?: string;
}

export interface SkillUpdateRequest {
  skillName: string;
  commitSha: string;
  /**
   * What the user decided about the Skill's Modified copies. Keeping one stops
   * managing it. Replacing one covers only the version they saw.
   */
  edits?: {
    answer: "keep" | "replace";
    copies: { targetId: BuiltInTargetId; version?: FolderVersion }[];
  };
}

/**
 * What updateSkills did. The Skills are updated together, with their copies, or
 * not at all. "undecided" means some have edits the user hasn't decided about,
 * so none were.
 */
export type SkillUpdateOutcome =
  | { kind: "undecided" }
  | {
      kind: "updated";
      /**
       * Where Loadout no longer manages the copy, because the user kept the
       * edits there.
       */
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
  /**
   * Refuses to disable without modifying saved choices if Managed Skills are
   * currently placed in the Target, returning its up-to-date state instead.
   */
  onlyIfEmpty?: boolean;
}

export interface TargetCleanupRequest {
  targetId: BuiltInTargetId;
  /** Disables the Target once its Synced copies are gone. */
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
  /** Names of the Managed Skills whose Modified copies stayed in the Target. */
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
 * What turnOnSkills did. The user decides about any Skill whose folder is
 * already taken in the Target. The rest are turned on together or not at all.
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
  /** Absent when the Skill's SKILL.md doesn't say. */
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

export interface LibraryOverview {
  skills: LibrarySkill[];
  targets: Target[];
  unmanagedSkills: UnmanagedSkill[];
  /**
   * Where Loadout couldn't look just now, so nobody knows whether there are
   * Unmanaged Skills. All of an AI tool's folder, or one in it.
   */
  unseen?: { targetId: BuiltInTargetId; skillName?: string }[];
  /** Set while every Skill is the newest one the last check found. */
  upToDate?: true;
  leftovers?: LeftoverFiles[];
  /**
   * Set while Loadout can't bring some copies up to date with the Library, such
   * as in an AI tool that came back. Those copies stay as they were placed.
   */
  outdated?: true;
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
  /** The Modified copy the user agreed to replace. */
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
 * What setSkillActiveInTarget did. Anything but "changed" left the files in the
 * way alone. The user has to choose what happens to them before the change can
 * go ahead.
 */
export type SkillTargetOutcome =
  | { kind: "changed"; skill: LibrarySkill }
  | { kind: "modified-copy"; version: FolderVersion }
  | { kind: "unmanaged-skill"; version: FolderVersion };

/**
 * What restoreTargetCopy did. The user can undo their changes, or delete the
 * copy, before Loadout gets to it. Then there is nothing left to replace.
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
 * What setSkillActiveInTargets did. Copies are placed together or not at all.
 * Whatever needs its own answer is left alone.
 */
export interface SkillTargetsOutcome {
  changed: BuiltInTargetId[];
  leftAlone: (
    | PlacementConflict
    | { kind: "modified-copy"; skillName: string; target: TargetReference }
  )[];
}

export interface CoreEngine extends GitHubConnection {
  /**
   * Opens a page in the user's browser. Refuses any that isn't on GitHub or the
   * GitHub CLI site.
   */
  openGitHubPage(url: string): Promise<void>;
  /**
   * Records how a check went, and says which reminders the user hasn't had yet,
   * even across restarts. thirdFailure is only true for the third scheduled
   * check in a row to fail. newlyAvailable counts versions not announced
   * before, and is 0 unless the report is shown.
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
   * Lists every Built-in Target, including undetected ones. Tries to bring
   * outdated copies in enabled Targets up to date first, like
   * getLibraryOverview.
   */
  listTargets(): Promise<Target[]>;
  /**
   * Opens a Target's Skills Folder in the file manager. Refuses if the AI tool
   * is no longer detected or the folder doesn't exist yet.
   */
  openTargetSkillsFolder(targetId: BuiltInTargetId): Promise<void>;
  /**
   * Saves whether Loadout manages Skills for an AI tool, and returns the Target
   * as it is now. Enabling brings outdated copies there up to date, except any
   * its drive can't store, and is undone if that fails. If another Target's
   * Skills Folder overlaps Loadout's data folder, the Target is enabled but its
   * copies have to wait. Disabling leaves the copies where they are. Refuses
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
  /**
   * Turns on Skills in one Target. Any that were on already are in neither list
   * of the outcome.
   */
  turnOnSkills(request: TurnOnSkillsRequest): Promise<TurnedOnSkills>;
  /**
   * Turns off Skills in one Target. Those with Modified copies stay on, so the
   * user doesn't lose their edits.
   */
  turnOffSkills(
    request: TurnOffSkillsRequest
  ): Promise<Pick<TargetCleanup, "keptModifiedCopies">>;
  /**
   * Finds the Skills in a Source without adding any to the Library. Takes a
   * GitHub repository link or its owner/repo shorthand, or a link to a folder
   * or SKILL.md on the default branch.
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
  /** Says whether a check is running or has to wait, without starting one. */
  getUpdateCheckState(): Promise<UpdateCheckState>;
  /**
   * Checks the Managed Skills for new versions, or joins a check under way.
   * Installs what it finds if the user turned on automatic updates. Throws an
   * UpdateCheckError if the check fails. One cut short because Loadout is
   * closing returns "skipped" instead.
   */
  checkForUpdates(): Promise<UpdateCheckResult>;
  /**
   * Does what checkForUpdates does, but only if a check is due. The frequency
   * the user chose decides that, but one is due sooner after a scheduled check
   * that didn't finish.
   */
  checkForUpdatesIfDue(): Promise<UpdateCheckResult>;
  /** Opens the Skill's folder on GitHub in the user's browser. */
  openSkillSource(skillName: string): Promise<void>;
  /**
   * Opens GitHub's comparison of the installed version with an available
   * update. Refuses any version other than the one currently offered for this
   * Skill.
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
  /** Lists the Managed Skills as getLibraryOverview does, without the rest. */
  listLibrarySkills(): Promise<LibrarySkill[]>;
  /**
   * Turns a Skill on or off in one Target, unless that needs the user's answer
   * first. Throws if a "blocked" obstacle is in the way.
   */
  setSkillActiveInTarget(
    change: SkillTargetChange
  ): Promise<SkillTargetOutcome>;
  /**
   * Turns a Skill on or off in several Targets, leaving any alone that have a
   * "blocked" obstacle or need the user's answer.
   */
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
  /**
   * Replaces a Modified copy with the Library's, once the user has agreed to
   * lose their edits. A copy deleted since stays off.
   */
  restoreTargetCopy(
    restore: TargetCopyRestore
  ): Promise<TargetCopyRestoreOutcome>;
  /**
   * Stops managing a Modified copy and leaves its files where they are. A copy
   * whose edits are gone stays managed.
   */
  stopManagingTargetCopy(copy: TargetCopyReference): Promise<LibrarySkill>;
  /**
   * Finds what is in the way of new copies of these Skills, so the user can
   * decide about it first. The Skills don't have to be in the Library yet.
   * Leaves out Targets that aren't enabled.
   */
  findPlacementConflicts(
    skillNames: string[],
    targetIds: BuiltInTargetId[]
  ): Promise<PlacementConflict[]>;
  /**
   * Opens the Skill's folder in the file manager. Refuses if it no longer holds
   * an Unmanaged Skill.
   */
  openUnmanagedSkillFolder(skill: UnmanagedSkillReference): Promise<void>;
  /**
   * Deletes an Unmanaged Skill if it is still the version the user agreed to
   * lose. Otherwise returns the version there now, to ask about.
   */
  removeUnmanagedSkill(
    removal: UnmanagedSkillRemoval
  ): Promise<UnmanagedSkillRemovalOutcome>;
}
