import { lstat, stat } from "node:fs/promises";
import { join } from "node:path";
import { gitHubSourceUrl } from "../shared/source-location";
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
import { hostPaths, type HostEnvironment } from "./host-environment";
import { openScheduledAlertsFile } from "./library/scheduled-alerts-file";
import { openWindowSettingsFile } from "./library/window-settings-file";
import { openAppearanceFile } from "./library/appearance-file";
import {
  isPlacedIn,
  openLibraryManifestFile,
  placementIn,
  type LibraryManifest,
  type ManagedSkill,
  type SkillPlacement,
} from "./library/library-manifest-file";
import { assertNewToLibrary } from "./library/library-status";
import { createLibraryUpdates } from "./library/skill-updates";
import { openUpdateHistoryFile } from "./library/update-history-file";
import { openUpdateSettingsFile } from "./library/update-settings-file";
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
import { isValidSkillName } from "./skills/skill-inspector";
import {
  openGitHubAllowance,
  type CreateSourceAdapter,
} from "./library/github-allowance-file";
import { downloadSkill } from "./sources/download-skill";
import type { SkillFile, SourceAdapter } from "./sources/source-adapter";
import { previewDiscoveredSkills } from "./sources/source-preview";
import { isMissingPathError } from "./storage/missing-path";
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
import {
  checkCopyFolder,
  removeSyncedSkillFolder,
} from "./targets/target-copies";
import { findUnmanagedSkills } from "./targets/unmanaged-skills";

export interface CoreEngineOptions {
  now?: () => number;
  dataDir: string;
  host: HostEnvironment;
  createSourceAdapter: CreateSourceAdapter;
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
  parentFolder: string;
  skillName: string;
  files: SkillFile[];
  mode: SkillFolderPlacementMode;
}

interface TargetSnapshot {
  resolvedTargets: ResolvedBuiltInTarget[];
  settings: TargetSettings;
  manifest: LibraryManifest;
  clashes: ReadonlyMap<BuiltInTargetId, TargetPause>;
}

function findDataFolderClash({
  clashes,
}: TargetSnapshot): TargetPause | undefined {
  return [...clashes.values()].find(
    (pause) => pause.kind === "data-folder-clash"
  );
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
    for (const { parentFolder, skillName, files, mode } of plannedCopies) {
      placements.push(
        await placeSkillFolder(parentFolder, skillName, files, mode)
      );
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
    throw new Error(`Unknown AI tool: ${targetId}`);
  }
  return entry;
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

function updateTargetCopy(
  skillName: string,
  incomingHash: string,
  expectedHash?: string
): SkillFolderPlacementMode {
  return {
    async verifyDisplaced(folder) {
      if (
        expectedHash &&
        (await checkCopyFolder(folder, expectedHash)) !== "synced"
      ) {
        throw new Error(
          `${skillName} changed during the update. Review its copies and try again.`
        );
      }
    },
    async canDiscardReplacement(folder) {
      return (await checkCopyFolder(folder, incomingHash)) === "synced";
    },
  };
}

function modifiedCopyError(
  target: Target,
  skillName: string,
  change: "overwrite" | "delete"
): Error {
  return new Error(
    `${target.name}'s copy of ${skillName} has changes made outside Loadout, and Loadout won't ${change} them unless you choose to.`
  );
}

async function describeLibrarySkill(
  skill: ManagedSkill,
  enabledTargets: readonly Target[],
  update: LibrarySkill["update"]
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
    ...(update && { update }),
    activeTargets,
  };
}

async function scanUnmanagedSkills(
  targets: readonly Target[],
  manifest: LibraryManifest
): Promise<UnmanagedSkill[]> {
  const found = await Promise.all(
    targets.map((target) => findUnmanagedSkills(target, manifest))
  );
  return found.flat();
}

async function describeTarget(
  { preset, paths }: ResolvedBuiltInTarget,
  settings: TargetSettings,
  manifest: LibraryManifest,
  pause?: TargetPause
): Promise<Target> {
  const { skillsFolder, detectionPaths } = paths;
  const detected = await anyTargetMarkerExists(detectionPaths);
  const base = {
    id: preset.id,
    name: preset.name,
    skillsFolder,
    detected,
    managedSkillCount: manifest
      .listSkills()
      .filter((skill) => isPlacedIn(skill, preset.id)).length,
    ...(preset.sharedSkillsNote && !paths.realSkillsFolder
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
    snapshot.manifest,
    snapshot.clashes.get(entry.preset.id)
  );
  if (target.pause) {
    throw new Error(target.pause.explanation);
  }
  if (!target.enabled) {
    throw new Error(`Loadout isn't managing Skills for ${target.name}.`);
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
      `${target.name} keeps its own ${skillName} folder in its Skills Folder, so Loadout can't place a Skill named ${skillName} there.`
    );
  }
  const folder = join(target.skillsFolder, skillName);
  if (!(await skillsFolderEntryExists(folder))) {
    return "create";
  }
  if (!(await isSkillFolder(folder))) {
    throw new Error(
      `${target.name} already has a folder named ${skillName} that isn't a Skill, and Loadout won't overwrite it. Move or rename that folder, then try again.`
    );
  }
  if (!overwriteUnmanagedSkill) {
    throw new Error(
      `${target.name} already has an Unmanaged Skill named ${skillName}, and Loadout won't overwrite it unless you choose to.`
    );
  }
  return "replace";
}

export function createCoreEngine({
  now = () => Date.now(),
  dataDir,
  host,
  createSourceAdapter,
  gitHub,
  fileManager,
  openExternal,
}: CoreEngineOptions): CoreEngine {
  const targetScope = host.sandboxTargetsDir ? "sandbox" : "real";
  const targetSettings = openTargetSettingsFile(
    join(
      dataDir,
      targetScope === "sandbox" ? "sandbox-targets.json" : "targets.json"
    )
  );
  const libraryManifest = openLibraryManifestFile(
    join(dataDir, "library.json"),
    targetScope
  );
  const libraryFolder = join(dataDir, "library");
  const runChangesSerially = createSerialQueue();
  const windowSettings = openWindowSettingsFile(
    join(dataDir, "window-settings.json")
  );
  const appearance = openAppearanceFile(join(dataDir, "appearance.json"));
  const updateSettings = openUpdateSettingsFile(
    join(dataDir, "update-settings.json")
  );
  const history = openUpdateHistoryFile(join(dataDir, "update-history.json"));
  function saveCheckData(save: () => Promise<void>) {
    return runChangesSerially(async () => {
      if (findDataFolderClash(await loadTargetSnapshot())) return;
      await save();
    });
  }
  const allowance = openGitHubAllowance(
    join(dataDir, "github-allowance.json"),
    gitHub,
    now,
    createSourceAdapter,
    saveCheckData
  );
  let quitting = false;
  const libraryUpdates = createLibraryUpdates(
    allowance,
    libraryManifest,
    {
      read: history.read,
      save(lastCheck, checked) {
        return saveCheckData(() => history.save(lastCheck, checked));
      },
    },
    updateSettings.getUpdateSettings,
    now,
    () => quitting
  );

  function resolveBuiltInTargets(): ResolvedBuiltInTarget[] {
    return builtInTargetPresets.map((preset) => {
      const paths = preset.resolvePaths(host);
      if (!host.sandboxTargetsDir) return { preset, paths };
      // Detect the AI Tool as usual, but reserve its real folder for overlap checks.
      return {
        preset,
        paths: {
          detectionPaths: paths.detectionPaths,
          realSkillsFolder: paths.skillsFolder,
          skillsFolder: hostPaths(host).join(
            host.sandboxTargetsDir,
            preset.id,
            "skills"
          ),
        },
      };
    });
  }

  async function loadTargetSnapshot(): Promise<TargetSnapshot> {
    const resolvedTargets = resolveBuiltInTargets();
    const [settings, manifest, clashes] = await Promise.all([
      targetSettings.read(),
      libraryManifest.read(),
      detectSkillsFolderClashes(resolvedTargets, host, dataDir),
    ]);
    return { resolvedTargets, settings, manifest, clashes };
  }

  async function describeAllTargets(
    snapshot?: TargetSnapshot
  ): Promise<Target[]> {
    const { resolvedTargets, settings, manifest, clashes } =
      snapshot ?? (await loadTargetSnapshot());
    return Promise.all(
      resolvedTargets.map((entry) =>
        describeTarget(entry, settings, manifest, clashes.get(entry.preset.id))
      )
    );
  }

  async function writableLibrarySnapshot() {
    const snapshot = await loadTargetSnapshot();
    const clash = findDataFolderClash(snapshot);
    if (clash) throw new Error(clash.explanation);
    return snapshot;
  }

  async function listEnabledTargets(
    snapshot?: TargetSnapshot
  ): Promise<Target[]> {
    return (await describeAllTargets(snapshot)).filter(
      (target) => target.enabled
    );
  }

  async function requireLibrarySkill(skillName: string): Promise<ManagedSkill> {
    const skill = (await libraryManifest.read()).findSkill(skillName);
    if (!skill) {
      throw new Error(`There's no Skill named ${skillName} in your Library.`);
    }
    return skill;
  }

  async function resolveSkillInTarget(
    { skillName, targetId }: TargetCopyReference,
    snapshot: TargetSnapshot
  ): Promise<{ skill: ManagedSkill; target: Target }> {
    const target = await enabledTarget(targetId, snapshot);
    await catchUpTargets(snapshot, [target]);
    const skill = await requireLibrarySkill(skillName);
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

  // A disabled, paused or undetected Target keeps its last placement hash.
  // Only a copy that still matches that placement can safely catch up with
  // the Library once the Target is available again.
  async function refreshOutdatedCopies(
    target: Target,
    unverifiedLibraryCopy: "fail" | "skip"
  ) {
    const manifest = await libraryManifest.read();
    const copies: PlannedCopy[] = [];
    const refreshed: ManagedSkill[] = [];
    for (const skill of manifest.listSkills()) {
      const placement = placementIn(skill, target.id);
      if (!placement || placement.contentHash === skill.contentHash) continue;
      if ((await checkPlacedCopy(skill, target)) !== "synced") continue;
      const files = await readSkillFolder(join(libraryFolder, skill.name));
      if (hashSkillFiles(files) !== skill.contentHash) {
        if (unverifiedLibraryCopy === "skip") continue;
        throw new Error(
          `The Library copy of ${skill.name} changed outside Loadout. Check its files and try again.`
        );
      }
      copies.push({
        parentFolder: target.skillsFolder,
        skillName: skill.name,
        files,
        mode: updateTargetCopy(
          skill.name,
          skill.contentHash,
          placement.contentHash
        ),
      });
      placement.contentHash = skill.contentHash;
      refreshed.push(skill);
    }
    if (copies.length > 0) {
      await placeCopies(copies, () => libraryManifest.saveSkills(refreshed));
    }
  }

  // Targets also become available again without a choice in Loadout, such as
  // when a clash is resolved or an AI tool comes back, so Loadout catches them
  // up whenever it looks at them. Run inside runChangesSerially. A Skill whose
  // Library copy can't be verified stays as placed until a later look, and
  // nothing changes while a Skills Folder overlaps Loadout's data folder.
  async function catchUpTargets(
    snapshot: TargetSnapshot,
    targets?: readonly Target[]
  ) {
    if (findDataFolderClash(snapshot)) return;
    for (const target of targets ?? (await listEnabledTargets(snapshot))) {
      await refreshOutdatedCopies(target, "skip");
    }
  }

  async function readLibraryPlacements() {
    const snapshot = await loadTargetSnapshot();
    const enabledTargets = await listEnabledTargets(snapshot);
    await catchUpTargets(snapshot, enabledTargets);
    // Catch-up can change placement hashes, but never adds or removes placements.
    const manifest = await libraryManifest.read();
    return { enabledTargets, manifest };
  }

  async function describeLibrarySkills(
    skills: ManagedSkill[],
    enabledTargets: readonly Target[]
  ): Promise<LibrarySkill[]> {
    const updates = await libraryUpdates;
    return Promise.all(
      skills.map((skill) =>
        describeLibrarySkill(skill, enabledTargets, updates.summary(skill))
      )
    );
  }

  async function describeLibrarySkillNamed(
    skillName: string
  ): Promise<LibrarySkill> {
    const [skill, enabledTargets] = await Promise.all([
      requireLibrarySkill(skillName),
      listEnabledTargets(),
    ]);
    return describeLibrarySkill(
      skill,
      enabledTargets,
      (await libraryUpdates).summary(skill)
    );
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

  const applying = new Set<Promise<number>>();

  async function applyUpdates(
    requests: SkillUpdateRequest[],
    mode: "manual" | "automatic",
    adapter: SourceAdapter
  ) {
    if (quitting) return 0;
    const update = downloadAndPlace(requests, mode, adapter);
    applying.add(update);
    try {
      return await update;
    } finally {
      applying.delete(update);
    }
  }

  async function downloadAndPlace(
    requests: SkillUpdateRequest[],
    mode: "manual" | "automatic",
    adapter: SourceAdapter
  ) {
    const updates = await libraryUpdates;
    const downloads = await updates.download(requests, mode, adapter);
    if (!downloads.length) return 0;
    return runChangesSerially(async () => {
      if (
        mode === "automatic" &&
        !(await updateSettings.getUpdateSettings()).autoApplyUpdates
      )
        return 0;
      const snapshot = await writableLibrarySnapshot();
      const current = snapshot.manifest;
      const targets = await listEnabledTargets(snapshot);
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
        const skill = current.findSkill(skillName);
        if (!skill)
          throw new Error(`${skillName} is no longer in the Library.`);
        updates.requireUpdate(skill, request.commitSha);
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
          if (mode === "automatic" && copy !== "synced") continue;
          const decision = request.modifiedCopies?.[target.id];
          if (copy === "missing" || decision === "skip") continue;
          if (copy === "modified" && decision !== "overwrite")
            throw modifiedCopyError(target, skillName, "overwrite");
          copies.push({
            parentFolder: target.skillsFolder,
            skillName,
            files,
            mode: updateTargetCopy(
              skillName,
              contentHash,
              copy === "synced" ? placement.contentHash : undefined
            ),
          });
          placement.contentHash = contentHash;
        }
        skills.push({ ...skill, source, description, contentHash });
      }
      await placeCopies(copies, () => libraryManifest.saveSkills(skills));
      for (const skill of skills) updates.forget(skill.name);
      return skills.length;
    });
  }

  return {
    ...gitHub,
    recordCheckAlerts: openScheduledAlertsFile(
      join(dataDir, "scheduled-alerts.json"),
      saveCheckData
    ),
    async prepareToQuit() {
      // Finish the current download and placement, without starting another
      // automatic update or waiting for unrelated Source checks.
      quitting = true;
      await Promise.allSettled(applying);
      await runChangesSerially(async () => {});
    },
    getAppearance() {
      return runChangesSerially(appearance.read);
    },
    setAppearance(choice) {
      return runChangesSerially(async () => {
        await writableLibrarySnapshot();
        await appearance.save(choice);
      });
    },
    getWindowSettings: windowSettings.read,
    setWindowSettings(settings) {
      return runChangesSerially(async () => {
        await writableLibrarySnapshot();
        await windowSettings.save(settings);
      });
    },
    getUpdateSettings: updateSettings.getUpdateSettings,
    setUpdateSettings(settings) {
      return runChangesSerially(async () => {
        await writableLibrarySnapshot();
        await updateSettings.setUpdateSettings(settings);
      });
    },
    listTargets() {
      return runChangesSerially(async () => {
        const snapshot = await loadTargetSnapshot();
        await catchUpTargets(snapshot);
        return describeAllTargets(snapshot);
      });
    },

    async openTargetSkillsFolder(targetId) {
      const { paths } = resolveTargetById(resolveBuiltInTargets(), targetId);
      if (!(await anyTargetMarkerExists(paths.detectionPaths))) {
        throw new Error("This AI tool is no longer detected.");
      }
      // The OS opener can also launch files. Only hand it an existing directory.
      const folder = await stat(paths.skillsFolder).catch((error: unknown) => {
        if (isMissingPathError(error)) {
          throw new Error("The folder doesn't exist yet.", { cause: error });
        }
        throw error;
      });
      if (!folder.isDirectory()) {
        throw new Error("The path points to a file instead of a folder.");
      }
      await fileManager.openFolder(paths.skillsFolder);
    },

    setTargetEnabled(targetId, enabled, options) {
      return runChangesSerially(async () => {
        const snapshot = await loadTargetSnapshot();
        const entry = resolveTargetById(snapshot.resolvedTargets, targetId);
        const pause = snapshot.clashes.get(entry.preset.id);
        if (pause) {
          throw new Error(pause.explanation);
        }
        if (enabled) {
          if (!(await anyTargetMarkerExists(entry.paths.detectionPaths))) {
            throw new Error(
              `Loadout can't manage Skills for ${entry.preset.name} because it isn't detected.`
            );
          }
        } else if (options?.onlyIfEmpty) {
          const current = await describeTarget(
            entry,
            snapshot.settings,
            snapshot.manifest
          );
          if (current.managedSkillCount > 0) {
            return current;
          }
        }
        const settings = await targetSettings.saveEnabledChoice(
          entry.preset.id,
          enabled
        );
        const target = await describeTarget(entry, settings, snapshot.manifest);
        // During a data folder clash, a later look catches the Target up.
        if (
          target.enabled &&
          !snapshot.settings.isTargetEnabled(target.id) &&
          !findDataFolderClash(snapshot)
        ) {
          try {
            await refreshOutdatedCopies(target, "fail");
          } catch (error) {
            await targetSettings.saveEnabledChoice(target.id, false);
            throw error;
          }
        }
        return target;
      });
    },

    removeManagedSkillsFromTarget({
      targetId,
      disableTarget = false,
      expectedManagedSkillCount,
    }) {
      return runChangesSerially(async () => {
        const snapshot = await writableLibrarySnapshot();
        const target = await enabledTarget(targetId, snapshot);
        if (
          expectedManagedSkillCount !== undefined &&
          target.managedSkillCount !== expectedManagedSkillCount
        ) {
          throw new Error(
            `${target.name}'s Managed Skills changed while this dialog was open. Review the updated list and try again.`
          );
        }
        const removedSkills: string[] = [];
        const keptModifiedCopies: string[] = [];
        for (const skill of snapshot.manifest.listSkills()) {
          const placement = placementIn(skill, target.id);
          if (!placement) continue;
          const outcome = await removeSyncedSkillFolder(
            target.skillsFolder,
            skill.name,
            placement.contentHash
          );
          if (outcome === "modified") {
            keptModifiedCopies.push(skill.name);
            continue;
          }
          await libraryManifest.removePlacement(skill.name, target.id);
          removedSkills.push(skill.name);
        }
        // Modified copies keep their placements, so they stay protected if
        // the Target is enabled again.
        const settings = disableTarget
          ? await targetSettings.saveEnabledChoice(target.id, false)
          : snapshot.settings;
        return {
          target: await describeTarget(
            resolveTargetById(snapshot.resolvedTargets, target.id),
            settings,
            await libraryManifest.read()
          ),
          removedSkills,
          keptModifiedCopies,
        };
      });
    },

    async previewSource(sourceInput) {
      const discovery = await allowance.runSourceOperation(
        "manual",
        (adapter) => adapter.discoverSkills(sourceInput)
      );
      return previewDiscoveredSkills(discovery, await libraryManifest.read());
    },

    async installSkills(requests, onProgress) {
      // Downloads can take minutes. Let Target choices and other Library
      // changes finish while waiting, then plan against the latest state.
      const downloads: DownloadedSkill[] = [];
      await allowance.runSourceOperation("manual", async (adapter) => {
        let downloadedFiles = 0;
        for (const [skillIndex, request] of requests.entries()) {
          const report = () =>
            onProgress?.({ kind: "downloading", skillIndex, downloadedFiles });
          report();
          const skill = await downloadSkill(adapter, request.source, () => {
            downloadedFiles++;
            report();
          });
          downloads.push({
            ...request,
            ...skill,
          });
        }
      });
      onProgress?.({ kind: "placing" });
      return runChangesSerially(async () => {
        const snapshot = await writableLibrarySnapshot();
        const { manifest } = snapshot;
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
            const replacing = overwriteUnmanagedSkillIn.includes(target.id);
            const mode = await choosePlacementMode(target, name, replacing);
            if (replacing && mode === "create") {
              throw new Error(
                `${target.name} no longer has a folder named ${name}. Review the installation and try again.`
              );
            }
            plannedCopies.push({
              parentFolder: target.skillsFolder,
              skillName: name,
              files,
              mode,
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
        return describeLibrarySkills(skills, await listEnabledTargets());
      });
    },

    async checkSkillForUpdate(skillName) {
      const { source } = await requireLibrarySkill(skillName);
      const update = await allowance.runSourceOperation("manual", (adapter) =>
        adapter.createUpdateCheck()(source)
      );
      return !!update;
    },

    async getUpdateCheckState() {
      return (await libraryUpdates).getCheckState();
    },
    async checkForUpdates() {
      return (await libraryUpdates).check("manual", applyUpdates);
    },
    async checkForUpdatesIfDue() {
      return (await libraryUpdates).check("scheduled", applyUpdates);
    },

    async openSkillSource(skillName) {
      const { source } = await requireLibrarySkill(skillName);
      const url = gitHubSourceUrl(source);
      if (!url) throw new Error("This Skill has no valid GitHub Source.");
      await openExternal(url);
    },

    async openSkillChanges(skillName, commitSha) {
      const skill = await requireLibrarySkill(skillName);
      (await libraryUpdates).requireUpdate(skill, commitSha);
      const compareUrl = allowance.compareUrl?.(skill.source, commitSha);
      if (!compareUrl) throw new Error("This Source has no comparison page.");
      await openExternal(compareUrl);
    },

    async updateSkills(requests) {
      await allowance.runSourceOperation("manual", (adapter) =>
        applyUpdates(requests, "manual", adapter)
      );
    },

    getLibraryOverview() {
      return runChangesSerially(async () => {
        const { enabledTargets, manifest } = await readLibraryPlacements();
        const [skills, unmanagedSkills] = await Promise.all([
          describeLibrarySkills(manifest.listSkills(), enabledTargets),
          scanUnmanagedSkills(enabledTargets, manifest),
        ]);
        return { skills, enabledTargets, unmanagedSkills };
      });
    },
    listLibrarySkills() {
      return runChangesSerially(async () => {
        const { enabledTargets, manifest } = await readLibraryPlacements();
        return describeLibrarySkills(manifest.listSkills(), enabledTargets);
      });
    },

    setSkillActiveInTarget(change) {
      return runChangesSerially(async () => {
        const { skill, target } = await resolveSkillInTarget(
          change,
          await writableLibrarySnapshot()
        );
        if (isPlacedIn(skill, target.id) === change.active) {
          return describeLibrarySkillNamed(skill.name);
        }
        if (!change.active) {
          const placement = requirePlacement(skill, target);
          if (change.deleteModifiedCopy) {
            await removeSkillFolder(join(target.skillsFolder, skill.name));
          } else {
            const outcome = await removeSyncedSkillFolder(
              target.skillsFolder,
              skill.name,
              placement.contentHash
            );
            if (outcome === "modified") {
              throw modifiedCopyError(target, skill.name, "delete");
            }
          }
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
        const snapshot = await writableLibrarySnapshot();
        const skill = snapshot.manifest.findSkill(skillName);
        if (!skill) {
          throw new Error(
            `There's no Skill named ${skillName} in your Library.`
          );
        }
        const placedTargets = (await listEnabledTargets(snapshot)).filter(
          (target) => isPlacedIn(skill, target.id)
        );
        const outcomes = await Promise.all(
          placedTargets.map(async (target) => ({
            target,
            outcome: await removeSyncedSkillFolder(
              target.skillsFolder,
              skill.name,
              requirePlacement(skill, target).contentHash
            ),
          }))
        );
        await libraryManifest.removeSkill(skill.name);
        (await libraryUpdates).forget(skill.name);
        await removeSkillFolder(join(libraryFolder, skill.name));
        return {
          keptModifiedCopies: outcomes
            .filter(({ outcome }) => outcome === "modified")
            .map(({ target: { id, name } }) => ({ id, name })),
        };
      });
    },

    checkTargetCopy(copy) {
      return runChangesSerially(async () => {
        const { skill, target } = await resolveSkillInTarget(
          copy,
          await loadTargetSnapshot()
        );
        return checkPlacedCopy(skill, target);
      });
    },

    restoreTargetCopy(restore) {
      return runChangesSerially(async () => {
        const { skill, target } = await resolveSkillInTarget(
          restore,
          await writableLibrarySnapshot()
        );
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
        const { skill, target } = await resolveSkillInTarget(
          copy,
          await writableLibrarySnapshot()
        );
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

    listUnmanagedSkills() {
      // Wait for changes such as a catch-up, so their working folders are
      // never listed as Unmanaged Skills.
      return runChangesSerially(async () => {
        const [targets, manifest] = await Promise.all([
          listEnabledTargets(),
          libraryManifest.read(),
        ]);
        return scanUnmanagedSkills(targets, manifest);
      });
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
