export type {
  ActiveTarget,
  BuiltInTargetId,
  CoreEngine,
  GitHubStatus,
  InstallSkillRequest,
  LibraryRemoval,
  LibrarySkill,
  LibraryStatus,
  LinkedSource,
  RejectedSkillFolder,
  SkillPreview,
  SkillSource,
  SkillTargetChange,
  SourcePreview,
  Target,
  TargetCopyReference,
  TargetCopyRestore,
  TargetCopyState,
  TargetPause,
  TargetReference,
  UnmanagedCollision,
  UnmanagedSkill,
  UnmanagedSkillReference,
} from "./api";
export { createCoreEngine, type CoreEngineOptions } from "./core-engine";
export type { FileManager } from "./file-manager";
export { gitHubVerificationUrl } from "./sources/github-device-flow";
export type { SecretStore } from "./sources/github-credentials";
export {
  createGitHubConnection,
  type GitHubSourceAdapterOptions,
} from "./sources/github-source-adapter";
export {
  currentHostEnvironment,
  type HostEnvironment,
} from "./host-environment";
