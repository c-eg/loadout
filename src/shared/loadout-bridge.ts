import type { CoreEngine } from "../core/api";

export type {
  BuiltInTargetId,
  GitHubStatus,
  InstallSkillRequest,
  LibrarySkill,
  LibraryStatus,
  LinkedSource,
  RejectedSkillFolder,
  SkillPreview,
  SkillSource,
  SkillTargetChange,
  SourcePreview,
  Target,
  TargetPause,
  TargetReference,
  UnmanagedCollision,
  UnmanagedSkill,
  UnmanagedSkillReference,
} from "../core/api";

export interface LoadoutBridge extends CoreEngine {
  copyGitHubCode(): Promise<void>;
  openGitHubVerification(): Promise<void>;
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
  checkSkillForUpdate: "loadout:check-skill-for-update",
  listTargets: "loadout:list-targets",
  setTargetEnabled: "loadout:set-target-enabled",
  previewSource: "loadout:preview-source",
  installSkills: "loadout:install-skills",
  listLibrarySkills: "loadout:list-library-skills",
  setSkillActiveInTarget: "loadout:set-skill-active-in-target",
  removeSkillFromLibrary: "loadout:remove-skill-from-library",
  findUnmanagedCollisions: "loadout:find-unmanaged-collisions",
  listUnmanagedSkills: "loadout:list-unmanaged-skills",
  openUnmanagedSkillFolder: "loadout:open-unmanaged-skill-folder",
  removeUnmanagedSkill: "loadout:remove-unmanaged-skill",
} as const satisfies Record<keyof LoadoutBridge, string>;
