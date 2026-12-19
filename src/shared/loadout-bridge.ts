import type { CompletedUpdateCheck, CoreEngine } from "../core/api";
import type { DesktopPlatform } from "./window-chrome";

export type * from "../core/api";

export const scheduledCheckFinished = "loadout:scheduled-check-finished";
export type ScheduledCheckResult =
  CompletedUpdateCheck | { kind: "error"; message: string };

export interface LoadoutOperations extends Omit<
  CoreEngine,
  "checkSkillForUpdate" | "checkForUpdatesIfDue"
> {
  copyGitHubCode(): Promise<void>;
  openGitHubVerification(): Promise<void>;
}

export interface LoadoutBridge extends LoadoutOperations {
  readonly platform: DesktopPlatform;
  onScheduledCheck(
    listener: (result: ScheduledCheckResult) => void
  ): () => void;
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
  setTargetEnabled: "loadout:set-target-enabled",
  removeManagedSkillsFromTarget: "loadout:remove-managed-skills-from-target",
  previewSource: "loadout:preview-source",
  installSkills: "loadout:install-skills",
  getAppearance: "loadout:get-appearance",
  setAppearance: "loadout:set-appearance",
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
