import {
  PublicRepositoryNotFound,
  UpdateCheckError,
  type CompletedUpdateCheck,
  type CoreEngine,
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

// Where the tray and notifications lead. Updates is a page of the Library.
export const destinations = [
  { id: "library", label: "Library" },
  { id: "updates", label: "Updates" },
  { id: "settings", label: "Settings" },
] as const;
export type Destination = (typeof destinations)[number]["id"];

export const navigate = "loadout:navigate";
export const checkFinished = "loadout:check-finished";
export const installProgressChannel = (id: string) =>
  `loadout:install-progress:${id}`;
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
  signInAvailable: boolean;
}

// Electron only carries the message of a thrown error across the bridge.
// Preserve a recoverable repository miss without matching English text.
export function previewSourceForRenderer(engine: CoreEngine) {
  return async (
    source: string
  ): Promise<SourcePreview | MissingPublicRepository> => {
    try {
      return await engine.previewSource(source);
    } catch (error) {
      if (!(error instanceof PublicRepositoryNotFound)) throw error;
      return {
        kind: "missing-public-repository",
        repository: error.repository,
        signInAvailable: error.signInAvailable,
      };
    }
  };
}

// A failed check still says how far it got, so it crosses the bridge as a value.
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
> {
  checkForUpdates(): Promise<CheckOutcome | BackgroundCheck>;
  previewSource(
    source: string
  ): Promise<SourcePreview | MissingPublicRepository>;
  copyGitHubCode(): Promise<void>;
  openGitHubVerification(): Promise<void>;
  changeZoom(action: ZoomAction): Promise<void>;
}

export interface LoadoutBridge extends LoadoutOperations {
  readonly platform: DesktopPlatform;
  getZoomFactor(): number;
  onNavigate(listener: (destination: Destination) => void): () => void;
  onCheckFinished(listener: (result: CheckEvent) => void): () => void;
}

export type LoadoutBridgeResponse<T> =
  { ok: true; value: T } | { ok: false; message: string };

export const loadoutBridgeChannels = {
  getGitHubStatus: "loadout:github-status",
  startGitHubSignIn: "loadout:github-start",
  pollGitHubSignIn: "loadout:github-poll",
  cancelGitHubSignIn: "loadout:github-cancel",
  signOutOfGitHub: "loadout:github-sign-out",
  copyGitHubCode: "loadout:github-copy-code",
  openGitHubVerification: "loadout:github-open-verification",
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
