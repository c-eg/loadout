import { lstat, stat } from "node:fs/promises";
import { join } from "node:path";
import type {
  BuiltInTargetId,
  CoreEngine,
  LibrarySkill,
  Target,
  TargetPause,
  UnmanagedSkill,
  UnmanagedSkillReference,
} from "./api";
import type { FileManager } from "./file-manager";
import type { HostEnvironment } from "./host-environment";
import {
  openLibraryManifestFile,
  type ManagedSkill,
} from "./library/library-manifest-file";
import { createSerialQueue } from "./serial-queue";
import { hashSkillFiles } from "./skills/skill-content-hash";
import {
  isSkillFolder,
  placeSkillFolder,
  readSkillFolder,
  removeSkillFolder,
  type SkillFolderPlacement,
  type SkillFolderPlacementMode,
} from "./skills/skill-folder";
import { inspectSkill, type InspectedSkill } from "./skills/skill-inspector";
import type { SkillFile, SourceAdapter } from "./sources/source-adapter";
import {
  builtInTargetPresets,
  isToolOwnedFolder,
  type ResolvedBuiltInTarget,
} from "./targets/built-in-target-presets";
import { detectSkillsFolderClashes } from "./targets/skills-folder-clashes";
import {
  openTargetSettingsFile,
  type TargetSettings,
} from "./targets/target-settings-file";
import { findUnmanagedSkills } from "./targets/unmanaged-skills";

export interface CoreEngineOptions {
  dataDir: string;
  host: HostEnvironment;
  sourceAdapter: SourceAdapter;
  fileManager: FileManager;
}

interface CopyDestination {
  parentFolder: string;
  mode: SkillFolderPlacementMode;
}

interface TargetSnapshot {
  resolvedTargets: ResolvedBuiltInTarget[];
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

async function placeCopies(
  skillName: string,
  files: SkillFile[],
  destinations: CopyDestination[],
  recordPlacement: () => Promise<void>
): Promise<void> {
  const placements: SkillFolderPlacement[] = [];
  try {
    for (const { parentFolder, mode } of destinations) {
      placements.push(
        await placeSkillFolder(parentFolder, skillName, files, mode)
      );
    }
    await recordPlacement();
  } catch (error) {
    await Promise.allSettled(
      placements.map((placement) => placement.rollBack())
    );
    throw error;
  }
  await Promise.allSettled(placements.map((placement) => placement.commit()));
}

function resolveTargetById(
  resolvedTargets: readonly ResolvedBuiltInTarget[],
  targetId: string
): ResolvedBuiltInTarget {
  const entry = resolvedTargets.find(
    (candidate) => candidate.preset.id === targetId
  );
  if (!entry) {
    throw new Error(`Unknown Target: ${targetId}`);
  }
  return entry;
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
  { preset, paths }: ResolvedBuiltInTarget,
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
  const entry = resolveTargetById(snapshot.resolvedTargets, targetId);
  const target = await describeTarget(
    entry,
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

async function choosePlacementMode(
  target: Target,
  skillName: string,
  overwriteUnmanagedSkill: boolean
): Promise<SkillFolderPlacementMode> {
  if (isToolOwnedFolder(target.id, skillName)) {
    throw new Error(
      `${target.name} keeps its own ${skillName} folder in its Skills Folder, so loadout can't place a Skill named ${skillName} there.`
    );
  }
  const folder = join(target.skillsFolder, skillName);
  if (!(await skillsFolderEntryExists(folder))) {
    return "create";
  }
  if (!(await isSkillFolder(folder))) {
    throw new Error(
      `${target.name} already has a folder named ${skillName} that isn't a Skill, and loadout won't overwrite it. Move or rename that folder, then try again.`
    );
  }
  if (!overwriteUnmanagedSkill) {
    throw new Error(
      `${target.name} already has an Unmanaged Skill named ${skillName}, and loadout won't overwrite it unless you choose to.`
    );
  }
  return "replace";
}

export function createCoreEngine({
  dataDir,
  host,
  sourceAdapter,
  fileManager,
}: CoreEngineOptions): CoreEngine {
  const targetSettings = openTargetSettingsFile(join(dataDir, "targets.json"));
  const libraryManifest = openLibraryManifestFile(
    join(dataDir, "library.json")
  );
  const libraryFolder = join(dataDir, "library");
  const runLibraryChangesSerially = createSerialQueue();

  function resolveBuiltInTargets(): ResolvedBuiltInTarget[] {
    return builtInTargetPresets.map((preset) => ({
      preset,
      paths: preset.resolvePaths(host),
    }));
  }

  async function loadTargetSnapshot(): Promise<TargetSnapshot> {
    const resolvedTargets = resolveBuiltInTargets();
    const [settings, clashes] = await Promise.all([
      targetSettings.read(),
      detectSkillsFolderClashes(resolvedTargets, host),
    ]);
    return { resolvedTargets, settings, clashes };
  }

  async function listEnabledTargets(): Promise<Target[]> {
    const { resolvedTargets, settings, clashes } = await loadTargetSnapshot();
    const targets = await Promise.all(
      resolvedTargets.map((entry) =>
        describeTarget(entry, settings, clashes.get(entry.preset.id))
      )
    );
    return targets.filter((target) => target.enabled);
  }

  async function requireLibrarySkill(skillName: string): Promise<ManagedSkill> {
    const skill = (await libraryManifest.read()).findSkill(skillName);
    if (!skill) {
      throw new Error(`There's no Skill named ${skillName} in your Library.`);
    }
    return skill;
  }

  async function findUnmanagedSkill({
    targetId,
    name,
  }: UnmanagedSkillReference): Promise<UnmanagedSkill> {
    const target = await enabledTarget(targetId, await loadTargetSnapshot());
    const skills = await findUnmanagedSkills(
      target,
      await libraryManifest.read()
    );
    const skill = skills.find((candidate) => candidate.name === name);
    if (!skill) {
      throw new Error(`${target.name} has no Unmanaged Skill named ${name}.`);
    }
    return skill;
  }

  async function ensureNotInLibrary(name: string) {
    if ((await libraryManifest.read()).findSkill(name)) {
      throw new Error(`A Skill named ${name} is already in your Library.`);
    }
  }

  return {
    async listTargets() {
      const { resolvedTargets, settings, clashes } = await loadTargetSnapshot();
      return Promise.all(
        resolvedTargets.map((entry) =>
          describeTarget(entry, settings, clashes.get(entry.preset.id))
        )
      );
    },

    async setTargetEnabled(targetId, enabled) {
      const resolvedTargets = resolveBuiltInTargets();
      const entry = resolveTargetById(resolvedTargets, targetId);
      const clashes = await detectSkillsFolderClashes(resolvedTargets, host);
      const pause = clashes.get(entry.preset.id);
      if (pause) {
        throw new Error(pause.explanation);
      }
      if (enabled) {
        if (!(await anyTargetMarkerExists(entry.paths.detectionPaths))) {
          throw new Error(
            `Cannot enable undetected Target: ${entry.preset.name}`
          );
        }
      }
      const settings = await targetSettings.saveEnabledChoice(
        entry.preset.id,
        enabled
      );
      return describeTarget(entry, settings);
    },

    async previewSkill(sourceInput) {
      const { source, files } = await sourceAdapter.fetchLatest(sourceInput);
      return { ...inspectValidSkill(files), source };
    },

    installSkill({ source, targetIds, overwriteUnmanagedSkillIn = [] }) {
      return runLibraryChangesSerially(async () => {
        const snapshot = await loadTargetSnapshot();
        const uniqueTargetIds = [...new Set(targetIds)];
        const targets = await Promise.all(
          uniqueTargetIds.map((targetId) => enabledTarget(targetId, snapshot))
        );
        const files = await sourceAdapter.fetchPinned(source);
        const { name, description } = inspectValidSkill(files);
        await ensureNotInLibrary(name);
        const destinations: CopyDestination[] = [
          { parentFolder: libraryFolder, mode: "create" },
        ];
        for (const target of targets) {
          destinations.push({
            parentFolder: target.skillsFolder,
            mode: await choosePlacementMode(
              target,
              name,
              overwriteUnmanagedSkillIn.includes(target.id)
            ),
          });
        }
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
        await placeCopies(name, files, destinations, () =>
          libraryManifest.addSkill(skill)
        );
        return toLibrarySkill(skill);
      });
    },

    async listLibrarySkills() {
      const manifest = await libraryManifest.read();
      return manifest.listSkills().map(toLibrarySkill);
    },

    setSkillActiveInTarget(change) {
      return runLibraryChangesSerially(async () => {
        const skill = await requireLibrarySkill(change.skillName);
        const target = await enabledTarget(
          change.targetId,
          await loadTargetSnapshot()
        );
        const alreadyActive = skill.placements.some(
          (placement) => placement.targetId === target.id
        );
        if (alreadyActive === change.active) {
          return toLibrarySkill(skill);
        }
        if (!change.active) {
          await removeSkillFolder(join(target.skillsFolder, skill.name));
          await libraryManifest.removePlacement(skill.name, target.id);
          return toLibrarySkill({
            ...skill,
            placements: skill.placements.filter(
              (placement) => placement.targetId !== target.id
            ),
          });
        }
        const mode = await choosePlacementMode(
          target,
          skill.name,
          change.overwriteUnmanagedSkill ?? false
        );
        const files = await readSkillFolder(join(libraryFolder, skill.name));
        const placement = {
          targetId: target.id,
          contentHash: hashSkillFiles(files),
        };
        await placeCopies(
          skill.name,
          files,
          [{ parentFolder: target.skillsFolder, mode }],
          () => libraryManifest.addPlacement(skill.name, placement)
        );
        return toLibrarySkill({
          ...skill,
          placements: [...skill.placements, placement],
        });
      });
    },

    removeSkillFromLibrary(skillName) {
      return runLibraryChangesSerially(async () => {
        const skill = await requireLibrarySkill(skillName);
        const placedTargetIds = new Set(
          skill.placements.map((placement) => placement.targetId)
        );
        const placedTargets = (await listEnabledTargets()).filter((target) =>
          placedTargetIds.has(target.id)
        );
        await Promise.all(
          [
            ...placedTargets.map((target) => target.skillsFolder),
            libraryFolder,
          ].map((parentFolder) =>
            removeSkillFolder(join(parentFolder, skill.name))
          )
        );
        await libraryManifest.removeSkill(skill.name);
      });
    },

    async listUnmanagedSkills() {
      const [targets, manifest] = await Promise.all([
        listEnabledTargets(),
        libraryManifest.read(),
      ]);
      const found = await Promise.all(
        targets.map((target) => findUnmanagedSkills(target, manifest))
      );
      return found.flat();
    },

    async openUnmanagedSkillFolder(reference) {
      const { folder } = await findUnmanagedSkill(reference);
      await fileManager.openFolder(folder);
    },

    removeUnmanagedSkill(reference) {
      return runLibraryChangesSerially(async () => {
        const { folder } = await findUnmanagedSkill(reference);
        await removeSkillFolder(folder);
      });
    },
  };
}
