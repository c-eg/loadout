import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { CoreEngine, Target } from './api';
import type { HostEnvironment } from './host-environment';
import { builtInTargetPresets, type BuiltInTargetPreset } from './targets/built-in-target-presets';
import {
  openTargetSettingsFile,
  savedEnabledChoice,
  type TargetSettings,
} from './targets/target-settings-file';

export interface CoreEngineOptions {
  dataDir: string;
  host: HostEnvironment;
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function anyDirectoryExists(paths: string[]): Promise<boolean> {
  const results = await Promise.all(paths.map(isDirectory));
  return results.includes(true);
}

function findBuiltInPreset(targetId: string): BuiltInTargetPreset {
  const preset = builtInTargetPresets.find((candidate) => candidate.id === targetId);
  if (!preset) {
    throw new Error(`Unknown Target: ${targetId}`);
  }
  return preset;
}

export function createCoreEngine({ dataDir, host }: CoreEngineOptions): CoreEngine {
  const targetSettings = openTargetSettingsFile(join(dataDir, 'targets.json'));

  async function describeTarget(preset: BuiltInTargetPreset, settings: TargetSettings): Promise<Target> {
    const { skillsDir, toolConfigDirs } = preset.resolvePaths(host);
    const detected = await anyDirectoryExists(toolConfigDirs);
    const enabled = savedEnabledChoice(settings, preset.id) ?? detected;
    return { id: preset.id, name: preset.name, skillsDir, detected, enabled };
  }

  async function enableNewlyDetectedTargets(targets: Target[], settings: TargetSettings) {
    const newlyDetected = targets.filter(
      (target) => target.detected && savedEnabledChoice(settings, target.id) === undefined,
    );
    if (newlyDetected.length > 0) {
      await targetSettings.saveEnabledChoicesNotYetMade(
        Object.fromEntries(newlyDetected.map((target) => [target.id, true])),
      );
    }
  }

  return {
    async listTargets() {
      const settings = await targetSettings.read();
      const targets = await Promise.all(
        builtInTargetPresets.map((preset) => describeTarget(preset, settings)),
      );
      await enableNewlyDetectedTargets(targets, settings);
      return targets;
    },

    async setTargetEnabled(targetId, enabled) {
      const preset = findBuiltInPreset(targetId);
      const settings = await targetSettings.saveEnabledChoice(targetId, enabled);
      return describeTarget(preset, settings);
    },
  };
}
