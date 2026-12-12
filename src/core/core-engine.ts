import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { CoreEngine, Target } from "./api";
import type { HostEnvironment } from "./host-environment";
import {
  builtInTargetPresets,
  type BuiltInTargetPreset,
} from "./targets/built-in-target-presets";
import {
  openTargetSettingsFile,
  savedEnabledChoice,
  type TargetSettings,
} from "./targets/target-settings-file";

export interface CoreEngineOptions {
  dataDir: string;
  host: HostEnvironment;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function anyPathExists(paths: string[]): Promise<boolean> {
  const results = await Promise.all(paths.map(pathExists));
  return results.includes(true);
}

function findBuiltInPreset(targetId: string): BuiltInTargetPreset {
  const preset = builtInTargetPresets.find(
    (candidate) => candidate.id === targetId
  );
  if (!preset) {
    throw new Error(`Unknown Target: ${targetId}`);
  }
  return preset;
}

export function createCoreEngine({
  dataDir,
  host,
}: CoreEngineOptions): CoreEngine {
  const targetSettings = openTargetSettingsFile(join(dataDir, "targets.json"));

  async function describeTarget(
    preset: BuiltInTargetPreset,
    settings: TargetSettings
  ): Promise<Target> {
    const { skillsDir, detectionPaths } = preset.resolvePaths(host);
    const detected = await anyPathExists(detectionPaths);
    const enabled =
      detected && savedEnabledChoice(settings, preset.id) === true;
    return {
      id: preset.id,
      name: preset.name,
      skillsDir,
      detected,
      enabled,
      ...(preset.sharedSkillsNote
        ? { sharedSkillsNote: preset.sharedSkillsNote }
        : {}),
    };
  }

  return {
    async listTargets() {
      const settings = await targetSettings.read();
      return Promise.all(
        builtInTargetPresets.map((preset) => describeTarget(preset, settings))
      );
    },

    async setTargetEnabled(targetId, enabled) {
      const preset = findBuiltInPreset(targetId);
      if (enabled) {
        const { detectionPaths } = preset.resolvePaths(host);
        if (!(await anyPathExists(detectionPaths))) {
          throw new Error(`Cannot enable undetected Target: ${preset.name}`);
        }
      }
      const settings = await targetSettings.saveEnabledChoice(
        targetId,
        enabled
      );
      return describeTarget(preset, settings);
    },
  };
}
