import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { BuiltInTarget, CoreEngine, CustomTarget, Target } from "./api";
import type { HostEnvironment } from "./host-environment";
import { createSerialQueue } from "./serial-queue";
import {
  builtInTargetPresets,
  type BuiltInTargetPreset,
} from "./targets/built-in-target-presets";
import { validateNewCustomTarget } from "./targets/custom-target-validation";
import {
  openTargetSettingsFile,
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

function findBuiltInPreset(targetId: string): BuiltInTargetPreset | undefined {
  return builtInTargetPresets.find((candidate) => candidate.id === targetId);
}

export function createCoreEngine({
  dataDir,
  host,
}: CoreEngineOptions): CoreEngine {
  const targetSettings = openTargetSettingsFile(join(dataDir, "targets.json"));
  const runCustomTargetAdditionsSerially = createSerialQueue();

  async function describeBuiltInTarget(
    preset: BuiltInTargetPreset,
    settings: TargetSettings
  ): Promise<BuiltInTarget> {
    const { skillsDir, detectionPaths } = preset.resolvePaths(host);
    const detected = await anyPathExists(detectionPaths);
    const enabled = detected && settings.isBuiltInTargetEnabled(preset.id);
    return {
      kind: "built-in",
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

  async function listTargets(): Promise<Target[]> {
    const settings = await targetSettings.read();
    const builtInTargets = await Promise.all(
      builtInTargetPresets.map((preset) =>
        describeBuiltInTarget(preset, settings)
      )
    );
    return [...builtInTargets, ...settings.customTargets];
  }

  return {
    listTargets,

    async setTargetEnabled(targetId, enabled) {
      const preset = findBuiltInPreset(targetId);
      if (!preset) {
        return targetSettings.saveCustomEnabledChoice(targetId, enabled);
      }
      if (enabled) {
        const { detectionPaths } = preset.resolvePaths(host);
        if (!(await anyPathExists(detectionPaths))) {
          throw new Error(`Cannot enable undetected Target: ${preset.name}`);
        }
      }
      const settings = await targetSettings.saveBuiltInEnabledChoice(
        preset.id,
        enabled
      );
      return describeBuiltInTarget(preset, settings);
    },

    addCustomTarget(details) {
      return runCustomTargetAdditionsSerially(async () => {
        const validation = await validateNewCustomTarget(
          details,
          host,
          await listTargets()
        );
        if (validation.status === "invalid") {
          return validation;
        }
        const target: CustomTarget = {
          kind: "custom",
          id: randomUUID(),
          ...validation.details,
          enabled: true,
        };
        await targetSettings.addCustomTarget(target);
        return { status: "added", target };
      });
    },

    removeCustomTarget(targetId) {
      return targetSettings.removeCustomTarget(targetId);
    },
  };
}
