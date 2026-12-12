import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { CoreEngine, Target } from './api';
import type { HostEnvironment } from './host-environment';
import { builtInTargetPresets, type BuiltInTargetPreset } from './targets/built-in-target-presets';
import { createTargetSettingsStore, type TargetSettings } from './targets/target-settings-store';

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
  const targetSettings = createTargetSettingsStore(join(dataDir, 'targets.json'));

  async function describeTarget(preset: BuiltInTargetPreset, settings: TargetSettings): Promise<Target> {
    const { skillsDir, toolConfigDirs } = preset.resolvePaths(host);
    const detected = await anyDirectoryExists(toolConfigDirs);
    const enabled = settings.builtInTargets[preset.id]?.enabled ?? detected;
    return { id: preset.id, name: preset.name, skillsDir, detected, enabled };
  }

  return {
    async listTargets() {
      const settings = await targetSettings.read();
      return Promise.all(builtInTargetPresets.map((preset) => describeTarget(preset, settings)));
    },

    async setTargetEnabled(targetId, enabled) {
      const preset = findBuiltInPreset(targetId);
      const settings = await targetSettings.setBuiltInTargetEnabled(targetId, enabled);
      return describeTarget(preset, settings);
    },
  };
}
