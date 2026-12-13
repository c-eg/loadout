import { lstat, stat } from "node:fs/promises";
import { join } from "node:path";
import { messageOf } from "../shared/error-message";
import type {
  ActiveTarget,
  BuiltInTargetId,
  CoreEngine,
  GitHubAccount,
  InstallSkillRequest,
  LibrarySkill,
  SkillUpdateRequest,
  Target,
  TargetCopyReference,
  TargetCopyState,
  TargetPause,
  UnmanagedCollision,
  UnmanagedSkill,
  UnmanagedSkillReference,
} from "./api";
import type { FileManager } from "./file-manager";
import type { HostEnvironment } from "./host-environment";
import {
  isPlacedIn,
  openLibraryManifestFile,
  placementIn,
  type ManagedSkill,
  type SkillPlacement,
} from "./library/library-manifest-file";
import {
  assertNewToLibrary,
  isSameSkillSource,
} from "./library/library-status";
import { createSerialQueue } from "./serial-queue";
import { hashSkillFiles } from "./skills/skill-content-hash";
import {
  isSkillFolder,
  placeSkillFolder,
  readSkillFolder,
  removeSkillFolder,
  skillEntryPoint,
  type SkillFolderPlacement,
  type SkillFolderPlacementMode,
} from "./skills/skill-folder";
import {
  inspectSkill,
  isValidSkillName,
  type InspectedSkill,
} from "./skills/skill-inspector";
import {
  SourceUnavailableError,
  type SkillFile,
  type SourceAdapter,
  type SourceUpdate,
} from "./sources/source-adapter";
import { previewDiscoveredSkills } from "./sources/source-preview";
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
import { checkCopyFolder } from "./targets/target-copies";
import { findUnmanagedSkills } from "./targets/unmanaged-skills";

export interface CoreEngineOptions {
  dataDir: string;
  host: HostEnvironment;
  sourceAdapter: SourceAdapter;
  gitHub: GitHubAccount;
  fileManager: FileManager;
  openExternal(url: string): Promise<void>;
}

interface DownloadedSkill extends InstallSkillRequest {
  name: string;
  description: string;
  files: SkillFile[];
  contentHash: string;
}

interface PlannedCopy {
  expectedHash?: string;
  parentFolder: string;
  skillName: string;
  files: SkillFile[];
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
  plannedCopies: PlannedCopy[],
  recordPlacement: () => Promise<void>
): Promise<void> {
  const placements: SkillFolderPlacement[] = [];
  try {
    for (const {
      parentFolder,
      skillName,
      files,
      mode,
      expectedHash,
    } of plannedCopies) {
      const placement = await placeSkillFolder(
        parentFolder,
        skillName,
        files,
        mode
      );
      placements.push(placement);
      // Check the actual displaced copy, including edits during staging or rename retries.
      if (
        expectedHash &&
        (!placement.displacedFolder ||
          (await checkCopyFolder(placement.displacedFolder, expectedHash)) !==
            "synced")
      ) {
        throw new Error(
          `${skillName} changed during the update. Review its copies and try again.`
        );
      }
    }
    await recordPlacement();
  } catch (error) {
    const results = await Promise.allSettled(
      placements.map((placement) => placement.rollBack())
    );
    const failures = results.flatMap((result, index) => {
      if (result.status === "fulfilled") {
        return [];
      }
      const { folder, displacedFolder } = placements[index]!;
      const original = displacedFolder
        ? ` Original preserved at ${displacedFolder}.`
        : "";
      return [`${folder} (${messageOf(result.reason)})${original}`];
    });
    if (failures.length > 0) {
      throw new Error(
        `${messageOf(error)} Recovery incomplete for ${failures.join(", ")}`,
        { cause: error }
      );
    }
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
  const inspection = inspectSkill(
    files.map((file) => file.path),
    files.find((file) => file.path === skillEntryPoint)?.content
  );
  if (!inspection.valid) {
    throw new Error(inspection.problem);
  }
  return inspection.skill;
}

function requirePlacement(skill: ManagedSkill, target: Target): SkillPlacement {
  const placement = placementIn(skill, target.id);
  if (!placement) {
    throw new Error(`${skill.name} isn't active in ${target.name}.`);
  }
  return placement;
}

async function checkPlacedCopy(
  skill: ManagedSkill,
  target: Target
): Promise<TargetCopyState> {
  return checkCopyFolder(
    join(target.skillsFolder, skill.name),
    requirePlacement(skill, target).contentHash
  );
}

function modifiedCopyError(
  target: Target,
  skillName: string,
  change: "overwrite" | "delete"
): Error {
  return new Error(
    `${target.name}'s copy of ${skillName} has changes made outside loadout, and loadout won't ${change} them unless you choose to.`
  );
}

async function describeLibrarySkill(
  skill: ManagedSkill,
  enabledTargets: readonly Target[]
): Promise<LibrarySkill> {
  const activeTargets = await Promise.all(
    builtInTargetPresets
      .filter((preset) => isPlacedIn(skill, preset.id))
      .map(async ({ id, name }): Promise<ActiveTarget> => {
        const target = enabledTargets.find((candidate) => candidate.id === id);
        return {
          id,
          name,
          copy: target ? await checkPlacedCopy(skill, target) : "not-checked",
        };
      })
  );
  return {
    name: skill.name,
    description: skill.description,
    source: skill.source,
    activeTargets,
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
  gitHub,
  fileManager,
  openExternal,
}: CoreEngineOptions): CoreEngine {
  const targetSettings = openTargetSettingsFile(join(dataDir, "targets.json"));
  const libraryManifest = openLibraryManifestFile(
    join(dataDir, "library.json")
  );
  const libraryFolder = join(dataDir, "library");
  const runChangesSerially = createSerialQueue();
  type UpdateResult = SourceUpdate | { kind: "unavailable"; reason: string };
  const updates = new Map<string, UpdateResult>();

  function requireUpdate({ skillName, commitSha }: SkillUpdateRequest) {
    const update = updates.get(skillName);
    if (update?.kind !== "available" || update.commitSha !== commitSha) {
      throw new Error(`Check for updates again before updating ${skillName}.`);
    }
    return update;
  }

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

  async function describeAllTargets(): Promise<Target[]> {
    const { resolvedTargets, settings, clashes } = await loadTargetSnapshot();
    return Promise.all(
      resolvedTargets.map((entry) =>
        describeTarget(entry, settings, clashes.get(entry.preset.id))
      )
    );
  }

  async function listEnabledTargets(): Promise<Target[]> {
    return (await describeAllTargets()).filter((target) => target.enabled);
  }

  async function requireLibrarySkill(skillName: string): Promise<ManagedSkill> {
    const skill = (await libraryManifest.read()).findSkill(skillName);
    if (!skill) {
      throw new Error(`There's no Skill named ${skillName} in your Library.`);
    }
    return skill;
  }

  async function resolveSkillInTarget({
    skillName,
    targetId,
  }: TargetCopyReference): Promise<{ skill: ManagedSkill; target: Target }> {
    const skill = await requireLibrarySkill(skillName);
    const target = await enabledTarget(targetId, await loadTargetSnapshot());
    return { skill, target };
  }

  async function placeLibraryCopy(
    skill: ManagedSkill,
    target: Target,
    mode: SkillFolderPlacementMode
  ): Promise<void> {
    const files = await readSkillFolder(join(libraryFolder, skill.name));
    const placement = {
      targetId: target.id,
      contentHash: hashSkillFiles(files),
    };
    await placeCopies(
      [
        {
          parentFolder: target.skillsFolder,
          skillName: skill.name,
          files,
          mode,
        },
      ],
      () => libraryManifest.addPlacement(skill.name, placement)
    );
  }

  async function describeLibrarySkills(
    skills: ManagedSkill[]
  ): Promise<LibrarySkill[]> {
    const enabledTargets = await listEnabledTargets();
    return Promise.all(
      skills.map(async (skill) => {
        const described = await describeLibrarySkill(skill, enabledTargets);
        const update = updates.get(skill.name);
        if (update?.kind === "unavailable") described.update = update;
        else if (update) {
          const { treeSha: _treeSha, ...summary } = update;
          described.update = summary;
        }
        return described;
      })
    );
  }

  async function describeLibrarySkillNamed(
    skillName: string
  ): Promise<LibrarySkill> {
    const [skill, enabledTargets] = await Promise.all([
      requireLibrarySkill(skillName),
      listEnabledTargets(),
    ]);
    return describeLibrarySkill(skill, enabledTargets);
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

  return {
    ...gitHub,
    listTargets() {
      return describeAllTargets();
    },

    setTargetEnabled(targetId, enabled) {
      return runChangesSerially(async () => {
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
      });
    },

    async previewSource(sourceInput) {
      const discovery = await sourceAdapter.discoverSkills(sourceInput);
      return previewDiscoveredSkills(discovery, await libraryManifest.read());
    },

    async installSkills(requests) {
      // Downloads can take minutes. Let Target choices and other Library
      // changes finish while waiting, then plan against the latest state.
      const downloads: DownloadedSkill[] = [];
      for (const request of requests) {
        const files = await sourceAdapter.fetchPreviewedRevision(
          request.source
        );
        const { name, description } = inspectValidSkill(files);
        downloads.push({
          ...request,
          files,
          name,
          description,
          contentHash: hashSkillFiles(files),
        });
      }
      return runChangesSerially(async () => {
        const [snapshot, manifest] = await Promise.all([
          loadTargetSnapshot(),
          libraryManifest.read(),
        ]);
        const skills: ManagedSkill[] = [];
        const plannedCopies: PlannedCopy[] = [];
        for (const {
          source,
          files,
          name,
          description,
          contentHash,
          targetIds,
          overwriteUnmanagedSkillIn = [],
        } of downloads) {
          const uniqueTargetIds = [...new Set(targetIds)];
          const targets = await Promise.all(
            uniqueTargetIds.map((targetId) => enabledTarget(targetId, snapshot))
          );
          assertNewToLibrary(manifest, name, source);
          if (skills.some((skill) => skill.name === name)) {
            throw new Error(
              `Only one Skill named ${name} can be installed at a time.`
            );
          }
          plannedCopies.push({
            parentFolder: libraryFolder,
            skillName: name,
            files,
            mode: "create",
          });
          for (const target of targets) {
            plannedCopies.push({
              parentFolder: target.skillsFolder,
              skillName: name,
              files,
              mode: await choosePlacementMode(
                target,
                name,
                overwriteUnmanagedSkillIn.includes(target.id)
              ),
            });
          }
          skills.push({
            name,
            description,
            source,
            contentHash,
            placements: targets.map((target) => ({
              targetId: target.id,
              contentHash,
            })),
          });
        }
        await placeCopies(plannedCopies, () =>
          libraryManifest.saveSkills(skills)
        );
        return describeLibrarySkills(skills);
      });
    },

    async checkSkillForUpdate(skillName) {
      const { source } = await requireLibrarySkill(skillName);
      return !!(await sourceAdapter.createUpdateCheck()(source));
    },

    async checkForUpdates() {
      const check = sourceAdapter.createUpdateCheck();
      const checked = (await libraryManifest.read()).listSkills();
      const results = new Map<string, UpdateResult>();
      for (const skill of checked) {
        try {
          const update = await check(skill.source);
          if (update) results.set(skill.name, update);
        } catch (error) {
          if (!(error instanceof SourceUnavailableError)) throw error;
          results.set(skill.name, {
            kind: "unavailable",
            reason: error.message,
          });
        }
      }
      // Keep local operations available during network I/O. Only publish
      // results for the same installed revisions we started with.
      await runChangesSerially(async () => {
        const current = await libraryManifest.read();
        for (const { name, source } of checked) {
          const installed = current.findSkill(name)?.source;
          if (
            !installed ||
            !isSameSkillSource(source, installed) ||
            installed.branch !== source.branch ||
            installed.commitSha !== source.commitSha
          )
            continue;
          const result = results.get(name);
          if (result) updates.set(name, result);
          else updates.delete(name);
        }
      });
    },

    async openSkillChanges(skillName, commitSha) {
      const { compareUrl } = requireUpdate({ skillName, commitSha });
      if (!compareUrl) throw new Error("This Source has no comparison page.");
      await openExternal(compareUrl);
    },

    async updateSkills(requests) {
      const downloads: (Pick<
        DownloadedSkill,
        "source" | "files" | "description" | "contentHash"
      > & { request: SkillUpdateRequest })[] = [];
      const manifest = await libraryManifest.read();
      const seen = new Set<string>();
      for (const request of requests) {
        const { skillName, commitSha } = request;
        const update = requireUpdate(request);
        const installed = manifest.findSkill(skillName);
        if (!installed || seen.has(skillName))
          throw new Error(`Invalid update for ${skillName}.`);
        seen.add(skillName);
        const source = {
          ...installed.source,
          commitSha,
          treeSha: update.treeSha,
        };
        try {
          const files = await sourceAdapter.fetchPreviewedRevision(source);
          const { name, description } = inspectValidSkill(files);
          if (name !== skillName)
            throw new SourceUnavailableError(
              `The Source now declares ${name} instead of ${skillName}. Check its location.`
            );
          downloads.push({
            request,
            source,
            files,
            description,
            contentHash: hashSkillFiles(files),
          });
        } catch (error) {
          if (
            error instanceof SourceUnavailableError &&
            updates.get(skillName) === update
          ) {
            updates.set(skillName, {
              kind: "unavailable",
              reason: error.message,
            });
          }
          throw error;
        }
      }
      await runChangesSerially(async () => {
        const [current, targets] = await Promise.all([
          libraryManifest.read(),
          listEnabledTargets(),
        ]);
        const copies: PlannedCopy[] = [];
        const skills: ManagedSkill[] = [];
        for (const {
          request,
          source,
          files,
          description,
          contentHash,
        } of downloads) {
          const { skillName } = request;
          requireUpdate(request);
          const skill = current.findSkill(skillName);
          if (!skill)
            throw new Error(`${skillName} is no longer in the Library.`);
          copies.push({
            parentFolder: libraryFolder,
            skillName,
            files,
            mode: "restore",
          });
          for (const target of targets) {
            const placement = placementIn(skill, target.id);
            if (!placement) continue;
            const copy = await checkPlacedCopy(skill, target);
            const decision = request.modifiedCopies?.[target.id];
            if (copy === "missing" || decision === "skip") continue;
            if (copy === "modified" && decision !== "overwrite")
              throw modifiedCopyError(target, skillName, "overwrite");
            copies.push({
              parentFolder: target.skillsFolder,
              skillName,
              files,
              mode: "restore",
              expectedHash:
                copy === "synced" ? placement.contentHash : undefined,
            });
            placement.contentHash = contentHash;
          }
          skills.push({ ...skill, source, description, contentHash });
        }
        await placeCopies(copies, () => libraryManifest.saveSkills(skills));
        for (const skill of skills) updates.delete(skill.name);
      });
    },

    async listLibrarySkills() {
      const manifest = await libraryManifest.read();
      return describeLibrarySkills(manifest.listSkills());
    },

    setSkillActiveInTarget(change) {
      return runChangesSerially(async () => {
        const { skill, target } = await resolveSkillInTarget(change);
        if (isPlacedIn(skill, target.id) === change.active) {
          return describeLibrarySkillNamed(skill.name);
        }
        if (!change.active) {
          const copy = await checkPlacedCopy(skill, target);
          if (copy === "modified" && !change.deleteModifiedCopy) {
            throw modifiedCopyError(target, skill.name, "delete");
          }
          await removeSkillFolder(join(target.skillsFolder, skill.name));
          await libraryManifest.removePlacement(skill.name, target.id);
          return describeLibrarySkillNamed(skill.name);
        }
        const mode = await choosePlacementMode(
          target,
          skill.name,
          change.overwriteUnmanagedSkill ?? false
        );
        await placeLibraryCopy(skill, target, mode);
        return describeLibrarySkillNamed(skill.name);
      });
    },

    removeSkillFromLibrary(skillName) {
      return runChangesSerially(async () => {
        const skill = await requireLibrarySkill(skillName);
        const placedTargets = (await listEnabledTargets()).filter((target) =>
          isPlacedIn(skill, target.id)
        );
        const copies = await Promise.all(
          placedTargets.map(async (target) => ({
            target,
            modified: (await checkPlacedCopy(skill, target)) === "modified",
          }))
        );
        await Promise.all(
          copies
            .filter(({ modified }) => !modified)
            .map(({ target }) =>
              removeSkillFolder(join(target.skillsFolder, skill.name))
            )
        );
        await libraryManifest.removeSkill(skill.name);
        updates.delete(skill.name);
        await removeSkillFolder(join(libraryFolder, skill.name));
        return {
          keptModifiedCopies: copies
            .filter(({ modified }) => modified)
            .map(({ target: { id, name } }) => ({ id, name })),
        };
      });
    },

    async checkTargetCopy(copy) {
      const { skill, target } = await resolveSkillInTarget(copy);
      return checkPlacedCopy(skill, target);
    },

    restoreTargetCopy(restore) {
      return runChangesSerially(async () => {
        const { skill, target } = await resolveSkillInTarget(restore);
        const copy = await checkPlacedCopy(skill, target);
        if (copy === "modified" && !restore.overwriteModifiedCopy) {
          throw modifiedCopyError(target, skill.name, "overwrite");
        }
        if (copy !== "synced") {
          await placeLibraryCopy(
            skill,
            target,
            copy === "missing" ? "create" : "restore"
          );
        }
        return describeLibrarySkillNamed(skill.name);
      });
    },

    stopManagingTargetCopy(copy) {
      return runChangesSerially(async () => {
        const { skill, target } = await resolveSkillInTarget(copy);
        requirePlacement(skill, target);
        await libraryManifest.removePlacement(skill.name, target.id);
        return describeLibrarySkillNamed(skill.name);
      });
    },

    async findUnmanagedCollisions(skillNames, targetIds) {
      const [targets, manifest] = await Promise.all([
        listEnabledTargets(),
        libraryManifest.read(),
      ]);
      const selected = targets.filter((target) =>
        targetIds.includes(target.id)
      );
      const collisions: UnmanagedCollision[] = [];
      for (const skillName of new Set(skillNames)) {
        if (!isValidSkillName(skillName)) {
          continue;
        }
        const managed = manifest.findSkill(skillName);
        for (const target of selected) {
          if (
            isToolOwnedFolder(target.id, skillName) ||
            (managed && isPlacedIn(managed, target.id))
          ) {
            continue;
          }
          // Ask the filesystem about the exact placement path. Case sensitivity
          // can vary by volume even on the same computer.
          if (await isSkillFolder(join(target.skillsFolder, skillName))) {
            collisions.push({
              skillName,
              target: { id: target.id, name: target.name },
            });
          }
        }
      }
      return collisions;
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
      return runChangesSerially(async () => {
        const { folder } = await findUnmanagedSkill(reference);
        await removeSkillFolder(folder);
      });
    },
  };
}
