import {
  GitHubSsoError,
  PublicRepositoryNotFound,
  UpdateCheckError,
  type CompletedUpdateCheck,
  type CoreEngine,
  type GitHubStatus,
  type LibrarySkill,
  type SourcePreview,
  type UpdateCheckFailure,
  type UpdateCheckResult,
} from "../core/api";
import { messageOf } from "./error-message";
import type { DesktopPlatform } from "./window-chrome";

export type * from "../core/api";

export type ZoomAction = "in" | "out" | "reset";

export const screens = [
  { id: "library", label: "Library" },
  { id: "settings", label: "Settings" },
] as const;
export type ScreenId = (typeof screens)[number]["id"];

/** Where the tray and notifications lead. Updates is a page of the Library. */
export const destinations = [
  { id: "library", label: "Library" },
  { id: "updates", label: "Updates" },
  { id: "settings", label: "Settings" },
] as const;
export type Destination = (typeof destinations)[number]["id"];

export const navigate = "loadout:navigate";
export const checkFinished = "loadout:check-finished";
export const gitHubStatusChanged = "loadout:github-status-changed";
export const progressChannel = (id: string) => `loadout:progress:${id}`;
export const methodsWithProgress = ["installSkills", "updateSkills"] as const;
export type ScheduledCheckResult = CompletedUpdateCheck | UpdateCheckFailure;

export type CheckOutcome = UpdateCheckResult | UpdateCheckFailure;
export type BackgroundCheck = { kind: "background" };
export type CheckEvent =
  | ScheduledCheckResult
  | BackgroundCheck
  | { kind: "manual"; result: CheckOutcome };

export interface MissingPublicRepository {
  kind: "missing-public-repository";
  repository: string;
  canConnect: boolean;
}

/** An organization needs the user to authorize GitHub CLI first. */
export interface SsoRequired {
  kind: "sso-required";
  message: string;
  /** Where the user can authorize GitHub CLI, if GitHub said. */
  ssoUrl?: string;
}

function ssoRequired(error: unknown): SsoRequired {
  if (!(error instanceof GitHubSsoError)) throw error;
  const { message, url } = error;
  return { kind: "sso-required", message, ssoUrl: url };
}

/**
 * Wraps previewSource to return the errors the user can act on as values.
 * Electron only carries the message of a thrown error across the bridge, and
 * the renderer shouldn't have to match English text.
 */
export function previewSourceForRenderer(engine: CoreEngine) {
  return async (
    source: string
  ): Promise<SourcePreview | MissingPublicRepository | SsoRequired> => {
    try {
      return await engine.previewSource(source);
    } catch (error) {
      if (!(error instanceof PublicRepositoryNotFound))
        return ssoRequired(error);
      const { repository, canConnect } = error;
      return { kind: "missing-public-repository", repository, canConnect };
    }
  };
}

export function installSkillsForRenderer(engine: CoreEngine) {
  return (
    ...install: Parameters<CoreEngine["installSkills"]>
  ): Promise<LibrarySkill[] | SsoRequired> =>
    engine.installSkills(...install).catch(ssoRequired);
}

/**
 * Turns a failed check into a value to cross the bridge, so the renderer gets
 * any progress the check can still report.
 */
export async function outcomeOf(
  check: Promise<UpdateCheckResult>
): Promise<CheckOutcome> {
  try {
    return await check;
  } catch (error) {
    const state = error instanceof UpdateCheckError ? error.state : undefined;
    return { kind: "error", message: messageOf(error), state };
  }
}

export interface LoadoutOperations extends Omit<
  CoreEngine,
  | "recordCheckAlerts"
  | "checkForUpdates"
  | "prepareToQuit"
  | "checkForUpdatesIfDue"
  | "previewSource"
  | "installSkills"
  | "onGitHubStatusChange"
> {
  /**
   * "background" leaves telling the user to the main process, because the
   * window was out of sight or closing.
   */
  checkForUpdates(): Promise<CheckOutcome | BackgroundCheck>;
  previewSource(
    source: string
  ): Promise<SourcePreview | MissingPublicRepository | SsoRequired>;
  installSkills(
    ...install: Parameters<CoreEngine["installSkills"]>
  ): Promise<LibrarySkill[] | SsoRequired>;
  /** Copies the command that signs in to GitHub CLI. Loadout never runs it. */
  copyGitHubLoginCommand(): Promise<void>;
  changeZoom(action: ZoomAction): Promise<void>;
}

export interface LoadoutBridge extends LoadoutOperations {
  readonly platform: DesktopPlatform;
  getZoomFactor(): number;
  onNavigate(listener: (destination: Destination) => void): () => void;
  /** Only for checks the renderer didn't ask for, such as scheduled ones. */
  onCheckFinished(listener: (result: CheckEvent) => void): () => void;
  onGitHubStatusChange(listener: (status: GitHubStatus) => void): () => void;
}

export type LoadoutBridgeResponse<T> =
  { ok: true; value: T } | { ok: false; message: string };

export const loadoutBridgeChannels = {
  getGitHubStatus: "loadout:github-status",
  connectGitHub: "loadout:github-connect",
  retryGitHub: "loadout:github-retry",
  disconnectGitHub: "loadout:github-disconnect",
  copyGitHubLoginCommand: "loadout:github-copy-login-command",
  openGitHubPage: "loadout:github-open-page",
  listTargets: "loadout:list-targets",
  openTargetSkillsFolder: "loadout:open-target-skills-folder",
  setTargetEnabled: "loadout:set-target-enabled",
  removeManagedSkillsFromTarget: "loadout:remove-managed-skills-from-target",
  turnOnSkills: "loadout:turn-on-skills",
  turnOffSkills: "loadout:turn-off-skills",
  previewSource: "loadout:preview-source",
  installSkills: "loadout:install-skills",
  getAppearance: "loadout:get-appearance",
  setAppearance: "loadout:set-appearance",
  changeZoom: "loadout:change-zoom",
  getWindowSettings: "loadout:get-window-settings",
  setWindowSettings: "loadout:set-window-settings",
  getUpdateSettings: "loadout:get-update-settings",
  setUpdateSettings: "loadout:set-update-settings",
  getUpdateCheckState: "loadout:get-update-check-state",
  checkForUpdates: "loadout:check-for-updates",
  openSkillSource: "loadout:open-skill-source",
  openSkillChanges: "loadout:open-skill-changes",
  updateSkills: "loadout:update-skills",
  getLibraryOverview: "loadout:get-library-overview",
  listLibrarySkills: "loadout:list-library-skills",
  setSkillActiveInTarget: "loadout:set-skill-active-in-target",
  setSkillActiveInTargets: "loadout:set-skill-active-in-targets",
  removeSkillFromLibrary: "loadout:remove-skill-from-library",
  restoreTargetCopy: "loadout:restore-target-copy",
  stopManagingTargetCopy: "loadout:stop-managing-target-copy",
  findPlacementConflicts: "loadout:find-placement-conflicts",
  openUnmanagedSkillFolder: "loadout:open-unmanaged-skill-folder",
  removeUnmanagedSkill: "loadout:remove-unmanaged-skill",
} as const satisfies Record<keyof LoadoutOperations, string>;
