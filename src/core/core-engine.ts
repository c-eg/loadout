import { lstat, stat } from "node:fs/promises";
import { join } from "node:path";
import { gitHubSourceUrl } from "../shared/source-location";
import type {
  ActiveTarget,
  CoreEngine,
  GitHubAccount,
  InstallSkillRequest,
  LibrarySkill,
  SkillUpdateRequest,
  Target,
  TargetCopyReference,
  UnmanagedCollision,
  UnmanagedSkill,
  UnmanagedSkillReference,
} from "./api";
import type { FileManager } from "./file-manager";
import type { HostEnvironment } from "./host-environment";
import { openScheduledAlertsFile } from "./library/scheduled-alerts-file";
import { openWindowSettingsFile } from "./library/window-settings-file";
import { openAppearanceFile } from "./library/appearance-file";
import {
  isPlacedIn,
  placementIn,
  type LibraryManifest,
  type ManagedSkill,
} from "./library/library-manifest-file";
import { assertNewToLibrary } from "./library/library-status";
import {
  createLibraryTurns,
  type LibraryWriter,
  type PlannedCopy,
} from "./library/library-turns";
import { createLibraryUpdates } from "./library/skill-updates";
import { openUpdateHistoryFile } from "./library/update-history-file";
import { openUpdateSettingsFile } from "./library/update-settings-file";
import { hashSkillFiles } from "./skills/skill-content-hash";
import {
  isSkillFolder,
  readSkillFolder,
  removeSkillFolder,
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
} from "./targets/built-in-target-presets";
import { openTargetSettingsFile } from "./targets/target-settings-file";
import {
  checkPlacedCopy,
  removeSyncedSkillFolder,
  requirePlacement,
  updateTargetCopy,
} from "./targets/target-copies";
import {
  describeTarget,
  describeTargets,
  isDetected,
  listEnabledTargets,
  requireEnabledTarget,
  resolveBuiltInTargets,
  resolveTargetById,
  type TargetSnapshot,
} from "./targets/target-snapshot";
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

async function skillsFolderEntryExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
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

function requireSkill(manifest: LibraryManifest, name: string): ManagedSkill {
  const skill = manifest.findSkill(name);
  if (!skill) {
    throw new Error(`There's no Skill named ${name} in your Library.`);
  }
  return skill;
}

async function findUnmanagedSkill(
  { targetId, name }: UnmanagedSkillReference,
  snapshot: TargetSnapshot
): Promise<UnmanagedSkill> {
  const target = await requireEnabledTarget(targetId, snapshot);
  const skills = await findUnmanagedSkills(target, snapshot.manifest);
  const skill = skills.find((candidate) => candidate.name === name);
  if (!skill) {
    throw new Error(`${target.name} has no Unmanaged Skill named ${name}.`);
  }
  return skill;
}

async function resolveSkillInTarget(
  { skillName, targetId }: TargetCopyReference,
  snapshot: TargetSnapshot,
  library: LibraryWriter
): Promise<{ skill: ManagedSkill; target: Target }> {
  const target = await requireEnabledTarget(targetId, snapshot);
  await library.catchUp(target);
  return { skill: requireSkill(snapshot.manifest, skillName), target };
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
  const targetSettings = openTargetSettingsFile(
    join(
      dataDir,
      host.sandboxTargetsDir ? "sandbox-targets.json" : "targets.json"
    )
  );
  const turns = createLibraryTurns({ dataDir, host, targetSettings });
  const windowSettings = openWindowSettingsFile(
    join(dataDir, "window-settings.json")
  );
  const appearance = openAppearanceFile(join(dataDir, "appearance.json"));
  const updateSettings = openUpdateSettingsFile(
    join(dataDir, "update-settings.json")
  );
  const history = openUpdateHistoryFile(join(dataDir, "update-history.json"));
  const allowance = openGitHubAllowance(
    join(dataDir, "github-allowance.json"),
    gitHub,
    now,
    createSourceAdapter,
    turns.saveIfWritable
  );
  let quitting = false;
  const libraryUpdates = createLibraryUpdates(
    allowance,
    turns.readManifest,
    {
      read: history.read,
      save(lastCheck, checked) {
        return turns.saveIfWritable(() => history.save(lastCheck, checked));
      },
    },
    updateSettings.getUpdateSettings,
    now,
    () => quitting
  );

  async function requireLibrarySkill(skillName: string): Promise<ManagedSkill> {
    return requireSkill(await turns.readManifest(), skillName);
  }

  async function placeLibraryCopy(
    skill: ManagedSkill,
    target: Target,
    mode: SkillFolderPlacementMode,
    library: LibraryWriter
  ): Promise<void> {
    const files = await readSkillFolder(join(turns.libraryFolder, skill.name));
    const placement = {
      targetId: target.id,
      contentHash: hashSkillFiles(files),
    };
    const others = skill.placements.filter(
      ({ targetId }) => targetId !== target.id
    );
    await library.place(
      [
        {
          parentFolder: target.skillsFolder,
          skillName: skill.name,
          files,
          mode,
        },
      ],
      [{ ...skill, placements: [...others, placement] }]
    );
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

  // A change writes the manifest, not the snapshot it started from.
  async function describeChangedSkill(
    skillName: string,
    snapshot: TargetSnapshot
  ): Promise<LibrarySkill> {
    const [skill] = await describeLibrarySkills(
      [await requireLibrarySkill(skillName)],
      await listEnabledTargets(snapshot)
    );
    return skill!;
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
    return turns.changeLibrary(async (snapshot, library) => {
      if (
        mode === "automatic" &&
        !(await updateSettings.getUpdateSettings()).autoApplyUpdates
      )
        return 0;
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
        const skill = snapshot.manifest.findSkill(skillName);
        if (!skill)
          throw new Error(`${skillName} is no longer in the Library.`);
        updates.requireUpdate(skill, request.commitSha);
        copies.push({
          parentFolder: turns.libraryFolder,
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
      await library.place(copies, skills);
      for (const skill of skills) updates.forget(skill.name);
      return skills.length;
    });
  }

  return {
    ...gitHub,
    recordCheckAlerts: openScheduledAlertsFile(
      join(dataDir, "scheduled-alerts.json"),
      turns.saveIfWritable
    ),
    async prepareToQuit() {
      // Finish the current download and placement, without starting another
      // automatic update or waiting for unrelated Source checks.
      quitting = true;
      await Promise.allSettled(applying);
      await turns.afterChanges(async () => {});
    },
    getAppearance() {
      return turns.afterChanges(appearance.read);
    },
    setAppearance(choice) {
      return turns.changeLibrary(() => appearance.save(choice));
    },
    getWindowSettings: windowSettings.read,
    setWindowSettings(settings) {
      return turns.changeLibrary(() => windowSettings.save(settings));
    },
    getUpdateSettings: updateSettings.getUpdateSettings,
    setUpdateSettings(settings) {
      return turns.changeLibrary(() =>
        updateSettings.setUpdateSettings(settings)
      );
    },
    listTargets() {
      return turns.look(describeTargets);
    },

    async openTargetSkillsFolder(targetId) {
      const entry = resolveTargetById(resolveBuiltInTargets(host), targetId);
      if (!(await isDetected(entry))) {
        throw new Error("This AI tool is no longer detected.");
      }
      // The OS opener can also launch files. Only hand it an existing directory.
      const { skillsFolder } = entry.paths;
      const folder = await stat(skillsFolder).catch((error: unknown) => {
        if (isMissingPathError(error)) {
          throw new Error("The folder doesn't exist yet.", { cause: error });
        }
        throw error;
      });
      if (!folder.isDirectory()) {
        throw new Error("The path points to a file instead of a folder.");
      }
      await fileManager.openFolder(skillsFolder);
    },

    setTargetEnabled(targetId, enabled, options) {
      return turns.changeTarget(async (snapshot, catchUp) => {
        const entry = resolveTargetById(snapshot.resolvedTargets, targetId);
        const pause = snapshot.clashes.get(entry.preset.id);
        if (pause) {
          throw new Error(pause.explanation);
        }
        if (enabled) {
          if (!(await isDetected(entry))) {
            throw new Error(
              `Loadout can't manage Skills for ${entry.preset.name} because it isn't detected.`
            );
          }
        } else if (options?.onlyIfEmpty) {
          const current = await describeTarget(entry, snapshot);
          if (current.managedSkillCount > 0) {
            return current;
          }
        }
        const settings = await targetSettings.saveEnabledChoice(
          entry.preset.id,
          enabled
        );
        const target = await describeTarget(entry, { ...snapshot, settings });
        if (target.enabled && !snapshot.settings.isTargetEnabled(target.id)) {
          try {
            await catchUp(target);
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
      return turns.changeLibrary(async (snapshot, library) => {
        const target = await requireEnabledTarget(targetId, snapshot);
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
          await library.removePlacement(skill.name, target.id);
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
            { ...snapshot, settings, manifest: await turns.readManifest() }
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
      return previewDiscoveredSkills(discovery, await turns.readManifest());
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
      return turns.changeLibrary(async (snapshot, library) => {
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
            uniqueTargetIds.map((targetId) =>
              requireEnabledTarget(targetId, snapshot)
            )
          );
          assertNewToLibrary(snapshot.manifest, name, source);
          if (skills.some((skill) => skill.name === name)) {
            throw new Error(
              `Only one Skill named ${name} can be installed at a time.`
            );
          }
          plannedCopies.push({
            parentFolder: turns.libraryFolder,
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
        await library.place(plannedCopies, skills);
        return describeLibrarySkills(
          skills,
          await listEnabledTargets(snapshot)
        );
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
      return turns.look(async ({ manifest }, enabledTargets) => {
        const [skills, unmanagedSkills] = await Promise.all([
          describeLibrarySkills(manifest.listSkills(), enabledTargets),
          scanUnmanagedSkills(enabledTargets, manifest),
        ]);
        return { skills, enabledTargets, unmanagedSkills };
      });
    },
    listLibrarySkills() {
      return turns.look(({ manifest }, enabledTargets) =>
        describeLibrarySkills(manifest.listSkills(), enabledTargets)
      );
    },

    setSkillActiveInTarget(change) {
      return turns.changeLibrary(async (snapshot, library) => {
        const { skill, target } = await resolveSkillInTarget(
          change,
          snapshot,
          library
        );
        if (isPlacedIn(skill, target.id) === change.active) {
          return describeChangedSkill(skill.name, snapshot);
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
          await library.removePlacement(skill.name, target.id);
          return describeChangedSkill(skill.name, snapshot);
        }
        const mode = await choosePlacementMode(
          target,
          skill.name,
          change.overwriteUnmanagedSkill ?? false
        );
        await placeLibraryCopy(skill, target, mode, library);
        return describeChangedSkill(skill.name, snapshot);
      });
    },

    removeSkillFromLibrary(skillName) {
      return turns.changeLibrary(async (snapshot, library) => {
        const skill = requireSkill(snapshot.manifest, skillName);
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
        await library.removeSkill(skill.name);
        (await libraryUpdates).forget(skill.name);
        await removeSkillFolder(join(turns.libraryFolder, skill.name));
        return {
          keptModifiedCopies: outcomes
            .filter(({ outcome }) => outcome === "modified")
            .map(({ target: { id, name } }) => ({ id, name })),
        };
      });
    },

    checkTargetCopy({ skillName, targetId }) {
      return turns.look(async (snapshot) => {
        const target = await requireEnabledTarget(targetId, snapshot);
        return checkPlacedCopy(
          requireSkill(snapshot.manifest, skillName),
          target
        );
      });
    },

    restoreTargetCopy(restore) {
      return turns.changeLibrary(async (snapshot, library) => {
        const { skill, target } = await resolveSkillInTarget(
          restore,
          snapshot,
          library
        );
        const copy = await checkPlacedCopy(skill, target);
        if (copy === "modified" && !restore.overwriteModifiedCopy) {
          throw modifiedCopyError(target, skill.name, "overwrite");
        }
        if (copy !== "synced") {
          await placeLibraryCopy(
            skill,
            target,
            copy === "missing" ? "create" : "restore",
            library
          );
        }
        return describeChangedSkill(skill.name, snapshot);
      });
    },

    stopManagingTargetCopy(copy) {
      return turns.changeLibrary(async (snapshot, library) => {
        const { skill, target } = await resolveSkillInTarget(
          copy,
          snapshot,
          library
        );
        requirePlacement(skill, target);
        await library.removePlacement(skill.name, target.id);
        return describeChangedSkill(skill.name, snapshot);
      });
    },

    findUnmanagedCollisions(skillNames, targetIds) {
      return turns.look(async ({ manifest }, enabledTargets) => {
        const selected = enabledTargets.filter((target) =>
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
      });
    },

    listUnmanagedSkills() {
      // Wait for changes such as a catch-up, so their working folders are
      // never listed as Unmanaged Skills.
      return turns.look(({ manifest }, enabledTargets) =>
        scanUnmanagedSkills(enabledTargets, manifest)
      );
    },

    async openUnmanagedSkillFolder(reference) {
      const { folder } = await turns.look((snapshot) =>
        findUnmanagedSkill(reference, snapshot)
      );
      await fileManager.openFolder(folder);
    },

    removeUnmanagedSkill(reference) {
      return turns.changeTarget(async (snapshot) => {
        const { folder } = await findUnmanagedSkill(reference, snapshot);
        await removeSkillFolder(folder);
      });
    },
  };
}
