import { lstat, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type {
  BuiltInTargetId,
  CoreEngine,
  LibrarySkill,
  Target,
  TargetPause,
} from "./api";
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
  type ResolvedTargetPaths,
} from "./targets/built-in-target-presets";
import { detectSkillsFolderClashes } from "./targets/skills-folder-clashes";
import {
  openTargetSettingsFile,
  type TargetSettings,
} from "./targets/target-settings-file";

export interface CoreEngineOptions {
  dataDir: string;
  host: HostEnvironment;
  sourceAdapter: SourceAdapter;
}

interface ResolvedBuiltInTarget {
  preset: BuiltInTargetPreset;
  paths: ResolvedTargetPaths;
}

interface TargetSnapshot {
  resolvedTargets: ResolvedBuiltInTarget[];
  resolvedById: Map<BuiltInTargetId, ResolvedBuiltInTarget>;
  settings: TargetSettings;
  clashes: ReadonlyMap<BuiltInTargetId, TargetPause>;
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

async function describeTarget(
  preset: BuiltInTargetPreset,
  paths: ResolvedTargetPaths,
  settings: TargetSettings,
  pause?: TargetPause
): Promise<Target> {
  const { skillsFolder, detectionPaths } = paths;
  const detected = await anyTargetMarkerExists(detectionPaths);
  const base = {
    id: preset.id,
    name: preset.name,
    skillsFolder,
    detected,
    ...(preset.sharedSkillsNote
      ? { sharedSkillsNote: preset.sharedSkillsNote }
      : {}),
  };
  if (pause) {
    return { ...base, enabled: false, pause };
  }
  return {
    ...base,
    enabled: detected && settings.isTargetEnabled(preset.id),
  };
}

async function enabledTarget(
  targetId: BuiltInTargetId,
  snapshot: TargetSnapshot
): Promise<Target> {
  const entry = snapshot.resolvedById.get(findBuiltInPreset(targetId).id)!;
  const target = await describeTarget(
    entry.preset,
    entry.paths,
    snapshot.settings,
    snapshot.clashes.get(entry.preset.id)
  );
  if (target.pause) {
    throw new Error(target.pause.explanation);
  }
  if (!target.enabled) {
    throw new Error(
      `${target.name} isn't enabled, so it can't receive Skills.`
    );
  }
  return target;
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

  function resolveBuiltInTargets(): ResolvedBuiltInTarget[] {
    return builtInTargetPresets.map((preset) => ({
      preset,
      paths: preset.resolvePaths(host),
    }));
  }

  function currentSkillsFolderClashes(
    resolvedTargets: readonly ResolvedBuiltInTarget[]
  ): Promise<ReadonlyMap<BuiltInTargetId, TargetPause>> {
    return detectSkillsFolderClashes(
      resolvedTargets.map(({ preset, paths }) => ({
        id: preset.id,
        name: preset.name,
        skillsFolder: paths.skillsFolder,
        ...(paths.skillsFolderEnvOverride
          ? { skillsFolderEnvOverride: paths.skillsFolderEnvOverride }
          : {}),
      })),
      host
    );
  }

  async function loadTargetSnapshot(): Promise<TargetSnapshot> {
    const resolvedTargets = resolveBuiltInTargets();
    const resolvedById = new Map(
      resolvedTargets.map((entry) => [entry.preset.id, entry])
    );
    const [settings, clashes] = await Promise.all([
      targetSettings.read(),
      currentSkillsFolderClashes(resolvedTargets),
    ]);
    return { resolvedTargets, resolvedById, settings, clashes };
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
      const { resolvedTargets, settings, clashes } = await loadTargetSnapshot();
      return Promise.all(
        resolvedTargets.map(({ preset, paths }) =>
          describeTarget(preset, paths, settings, clashes.get(preset.id))
        )
      );
    },

    async setTargetEnabled(targetId, enabled) {
      const preset = findBuiltInPreset(targetId);
      const resolvedTargets = resolveBuiltInTargets();
      const clashes = await currentSkillsFolderClashes(resolvedTargets);
      const pause = clashes.get(preset.id);
      if (pause) {
        throw new Error(pause.explanation);
      }
      const { paths } = resolvedTargets.find(
        (entry) => entry.preset.id === preset.id
      )!;
      if (enabled) {
        if (!(await anyTargetMarkerExists(paths.detectionPaths))) {
          throw new Error(`Cannot enable undetected Target: ${preset.name}`);
        }
      }
      const settings = await targetSettings.saveEnabledChoice(
        preset.id,
        enabled
      );
      return describeTarget(preset, paths, settings);
    },

    async previewSkill(sourceInput) {
      const { source, files } = await sourceAdapter.fetchLatest(sourceInput);
      return { ...inspectValidSkill(files), source };
    },

    installSkill({ source, targetIds }) {
      return runInstallsSerially(async () => {
        const snapshot = await loadTargetSnapshot();
        const uniqueTargetIds = [...new Set(targetIds)];
        const targets = await Promise.all(
          uniqueTargetIds.map((targetId) => enabledTarget(targetId, snapshot))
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
