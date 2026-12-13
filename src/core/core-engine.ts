import { lstat, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { BuiltInTargetId, CoreEngine, LibrarySkill, Target } from "./api";
import type { HostEnvironment } from "./host-environment";
import {
  openLibraryManifestFile,
  type ManagedSkill,
} from "./library/library-manifest-file";
import { createSerialQueue } from "./serial-queue";
import { hashSkillFiles } from "./skills/skill-content-hash";
import { writeSkillFolderAtomically } from "./skills/skill-folder";
import { inspectSkill, type InspectedSkill } from "./skills/skill-inspector";
import type { SkillFile, SourceAdapter } from "./sources/source-adapter";
import {
  builtInTargetPresets,
  type BuiltInTargetPreset,
} from "./targets/built-in-target-presets";
import {
  openTargetSettingsFile,
  type TargetSettings,
} from "./targets/target-settings-file";

export interface CoreEngineOptions {
  dataDir: string;
  host: HostEnvironment;
  sourceAdapter: SourceAdapter;
}

async function targetMarkerExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function skillsFolderEntryExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

async function anyTargetMarkerExists(paths: string[]): Promise<boolean> {
  const results = await Promise.all(paths.map(targetMarkerExists));
  return results.includes(true);
}

async function removeFolders(folders: string[]): Promise<void> {
  await Promise.all(
    folders.map((folder) => rm(folder, { recursive: true, force: true }))
  );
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

function inspectValidSkill(files: SkillFile[]): InspectedSkill {
  const inspection = inspectSkill(files);
  if (!inspection.valid) {
    throw new Error(inspection.problem);
  }
  return inspection.skill;
}

function toLibrarySkill(skill: ManagedSkill): LibrarySkill {
  const placedTargetIds = new Set(
    skill.placements.map((placement) => placement.targetId)
  );
  return {
    name: skill.name,
    description: skill.description,
    source: skill.source,
    activeTargets: builtInTargetPresets
      .filter((preset) => placedTargetIds.has(preset.id))
      .map(({ id, name }) => ({ id, name })),
  };
}

export function createCoreEngine({
  dataDir,
  host,
  sourceAdapter,
}: CoreEngineOptions): CoreEngine {
  const targetSettings = openTargetSettingsFile(join(dataDir, "targets.json"));
  const libraryManifest = openLibraryManifestFile(
    join(dataDir, "library.json")
  );
  const libraryFolder = join(dataDir, "library");
  const runInstallsSerially = createSerialQueue();

  async function describeTarget(
    preset: BuiltInTargetPreset,
    settings: TargetSettings
  ): Promise<Target> {
    const { skillsFolder, detectionPaths } = preset.resolvePaths(host);
    const detected = await anyTargetMarkerExists(detectionPaths);
    const enabled = detected && settings.isTargetEnabled(preset.id);
    return {
      id: preset.id,
      name: preset.name,
      skillsFolder,
      detected,
      enabled,
      ...(preset.sharedSkillsNote
        ? { sharedSkillsNote: preset.sharedSkillsNote }
        : {}),
    };
  }

  async function enabledTarget(
    targetId: BuiltInTargetId,
    settings: TargetSettings
  ): Promise<Target> {
    const target = await describeTarget(findBuiltInPreset(targetId), settings);
    if (!target.enabled) {
      throw new Error(
        `${target.name} isn't enabled, so it can't receive Skills.`
      );
    }
    return target;
  }

  async function ensureNameIsFree(name: string, targets: Target[]) {
    if ((await libraryManifest.read()).findSkill(name)) {
      throw new Error(`A Skill named ${name} is already in your Library.`);
    }
    for (const target of targets) {
      if (await skillsFolderEntryExists(join(target.skillsFolder, name))) {
        throw new Error(
          `${target.name} already has a folder named ${name} in its Skills Folder, and loadout won't overwrite it. Deselect ${target.name} or move that folder, then try again.`
        );
      }
    }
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
        if (!(await anyTargetMarkerExists(detectionPaths))) {
          throw new Error(`Cannot enable undetected Target: ${preset.name}`);
        }
      }
      const settings = await targetSettings.saveEnabledChoice(
        preset.id,
        enabled
      );
      return describeTarget(preset, settings);
    },

    async previewSkill(sourceInput) {
      const { source, files } = await sourceAdapter.fetchLatest(sourceInput);
      return { ...inspectValidSkill(files), source };
    },

    installSkill({ source, targetIds }) {
      return runInstallsSerially(async () => {
        const settings = await targetSettings.read();
        const uniqueTargetIds = [...new Set(targetIds)];
        const targets = await Promise.all(
          uniqueTargetIds.map((targetId) => enabledTarget(targetId, settings))
        );
        const files = await sourceAdapter.fetchPinned(source);
        const { name, description } = inspectValidSkill(files);
        await ensureNameIsFree(name, targets);
        const contentHash = hashSkillFiles(files);
        const skill: ManagedSkill = {
          name,
          description,
          source,
          contentHash,
          placements: targets.map((target) => ({
            targetId: target.id,
            contentHash,
          })),
        };
        const writtenFolders: string[] = [];
        try {
          for (const parentFolder of [
            libraryFolder,
            ...targets.map((target) => target.skillsFolder),
          ]) {
            writtenFolders.push(
              await writeSkillFolderAtomically(parentFolder, name, files)
            );
          }
          await libraryManifest.addSkill(skill);
        } catch (error) {
          await removeFolders(writtenFolders);
          throw error;
        }
        return toLibrarySkill(skill);
      });
    },

    async listLibrarySkills() {
      const manifest = await libraryManifest.read();
      return manifest.listSkills().map(toLibrarySkill);
    },
  };
}
