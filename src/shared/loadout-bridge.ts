import type { CoreEngine } from "../core/api";

export type {
  BuiltInTargetId,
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

export type LoadoutBridge = CoreEngine;

export type LoadoutBridgeResponse<T> =
  { ok: true; value: T } | { ok: false; message: string };

export const loadoutBridgeChannels = {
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
