import {
  PublicRepositoryNotFound,
  type CompletedUpdateCheck,
  type CoreEngine,
  type SourcePreview,
  type UpdateCheckResult,
} from "../core/api";
import type { DesktopPlatform } from "./window-chrome";

export type * from "../core/api";

export type ZoomAction = "in" | "out" | "reset";

export const screens = [
  { id: "library", label: "Library" },
  { id: "targets", label: "AI Tools" },
  { id: "settings", label: "Settings" },
] as const;
export type ScreenId = (typeof screens)[number]["id"];

export const navigate = "loadout:navigate";
export const checkFinished = "loadout:check-finished";
export const installProgressChannel = (id: string) =>
  `loadout:install-progress:${id}`;
export type ScheduledCheckResult =
  CompletedUpdateCheck | { kind: "error"; message: string };

export type CheckOutcome =
  UpdateCheckResult | { kind: "error"; message: string };
export type BackgroundCheck = { kind: "background" };
export type CheckEvent =
  | ScheduledCheckResult
  | BackgroundCheck
  | { kind: "manual"; result: CheckOutcome };
export type LibraryDestination =
  | { kind: "all" | "updates" }
  | { kind: "affected"; skills: CompletedUpdateCheck["skills"] };
export type NavigationDestination = ScreenId | LibraryDestination;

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

export interface LoadoutOperations extends Omit<
  CoreEngine,
  | "recordCheckAlerts"
  | "checkForUpdates"
  | "prepareToQuit"
  | "checkSkillForUpdate"
  | "checkForUpdatesIfDue"
  | "previewSource"
> {
  checkForUpdates(): Promise<UpdateCheckResult | BackgroundCheck>;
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
  onNavigate(
    listener: (destination: NavigationDestination) => void
  ): () => void;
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
  removeSkillFromLibrary: "loadout:remove-skill-from-library",
  checkTargetCopy: "loadout:check-target-copy",
  restoreTargetCopy: "loadout:restore-target-copy",
  stopManagingTargetCopy: "loadout:stop-managing-target-copy",
  findUnmanagedCollisions: "loadout:find-unmanaged-collisions",
  listUnmanagedSkills: "loadout:list-unmanaged-skills",
  openUnmanagedSkillFolder: "loadout:open-unmanaged-skill-folder",
  removeUnmanagedSkill: "loadout:remove-unmanaged-skill",
} as const satisfies Record<keyof LoadoutOperations, string>;
