import type { FileManager } from "../file-manager";
import type { HostEnvironment } from "../host-environment";
import type { GitHubAllowance } from "../library/github-allowance-file";
import type {
  LibraryManifest,
  ManagedSkill,
} from "../library/library-manifest-file";
import type { LibraryTurns } from "../library/library-turns";
import type { LibraryUpdates } from "../library/skill-updates";
import type { TargetSettingsFile } from "../targets/target-settings-file";
import type { SkillDescriber } from "./describe-skills";

// What the Core Engine's operations share. Each takes only what it needs.
export interface EngineContext {
  host: HostEnvironment;
  turns: LibraryTurns;
  targetSettings: TargetSettingsFile;
  allowance: GitHubAllowance;
  // Reads what the last check found, once.
  libraryUpdates: Promise<LibraryUpdates>;
  describer: SkillDescriber;
  fileManager: FileManager;
  openExternal(url: string): Promise<void>;
}

export function requireSkill(
  manifest: LibraryManifest,
  name: string
): ManagedSkill {
  const skill = manifest.findSkill(name);
  if (!skill) {
    throw new Error(`There's no Skill named ${name} in your Library.`);
  }
  return skill;
}
