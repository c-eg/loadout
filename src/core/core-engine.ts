import { stat } from "node:fs/promises";
import { join } from "node:path";
import { messageOf } from "../shared/error-message";
import { choiceCovers } from "../shared/skill-choice";
import { gitHubSourceUrl } from "../shared/source-location";
import type {
  ActiveTarget,
  CoreEngine,
  FolderVersion,
  GitHubAccount,
  InstallSkillRequest,
  LibrarySkill,
  PlacementConflict,
  SkillTargetOutcome,
  SkillUpdateRequest,
  Target,
  TargetCleanup,
  TargetCopyReference,
  TurnedOnSkills,
  TurnOnSkillsRequest,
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
import { builtInTargetPresets } from "./targets/built-in-target-presets";
import {
  changedSinceAgreed,
  findConflict,
  replaceAgreedFolder,
} from "./targets/placement-check";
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

function modifiedCopyError(target: Target, skillName: string): Error {
  return new Error(
    `${target.name}'s copy of ${skillName} has changes made outside Loadout, and Loadout won't overwrite them unless you choose to.`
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
    throw new Error(
      `${target.name} has no Skill named ${name} from outside Loadout.`
    );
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

// A conflict leaves what is in the way alone until the user agrees to replace it
// as it is now.
async function planPlacement(
  target: Target,
  skillName: string,
  agreedVersion: FolderVersion | undefined
): Promise<
  | { mode: SkillFolderPlacementMode; conflict?: undefined }
  | { mode?: undefined; conflict: PlacementConflict }
> {
  const conflict = await findConflict(target, skillName);
  if (!conflict) return { mode: "create" };
  return conflict.kind === "unmanaged-skill" &&
    conflict.version === agreedVersion
    ? { mode: replaceAgreedFolder(conflict, agreedVersion) }
    : { conflict };
}

// A Missing copy counts as off, so turning the Skill on puts it back.
async function isOnIn(skill: ManagedSkill, target: Target): Promise<boolean> {
  return (
    isPlacedIn(skill, target.id) &&
    (await checkPlacedCopy(skill, target)) !== "missing"
  );
}

async function turnOff(
  skills: ManagedSkill[],
  target: Target,
  library: LibraryWriter
): Promise<Pick<TargetCleanup, "removedSkills" | "keptModifiedCopies">> {
  // A Missing copy is only taken off the record. There is nothing to remove.
  const removedSkills: string[] = [];
  const keptModifiedCopies: string[] = [];
  for (const skill of skills) {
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
    if (outcome === "removed") removedSkills.push(skill.name);
  }
  return { removedSkills, keptModifiedCopies };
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

  async function planLibraryCopy(
    skill: ManagedSkill,
    target: Target,
    mode: SkillFolderPlacementMode
  ): Promise<{ copy: PlannedCopy; placed: ManagedSkill }> {
    const files = await readSkillFolder(
      join(turns.libraryFolder, skill.name)
    ).catch((error: unknown) => {
      throw new Error(
        `Loadout couldn't read ${skill.name} in your Library: ${messageOf(error)}`,
        { cause: error }
      );
    });
    const placement = {
      targetId: target.id,
      contentHash: hashSkillFiles(files),
    };
    const others = skill.placements.filter(
      ({ targetId }) => targetId !== target.id
    );
    return {
      copy: {
        parentFolder: target.skillsFolder,
        skillName: skill.name,
        files,
        mode,
      },
      placed: { ...skill, placements: [...others, placement] },
    };
  }

  async function placeLibraryCopy(
    skill: ManagedSkill,
    target: Target,
    mode: SkillFolderPlacementMode,
    library: LibraryWriter
  ): Promise<void> {
    const { copy, placed } = await planLibraryCopy(skill, target, mode);
    await library.place([copy], [placed]);
  }

  // Places every copy together, so a failure turns none of them on.
  async function turnOn(
    skills: ManagedSkill[],
    target: Target,
    library: LibraryWriter,
    replacing: TurnOnSkillsRequest["replacing"] = []
  ): Promise<TurnedOnSkills> {
    const copies: PlannedCopy[] = [];
    const placedSkills: ManagedSkill[] = [];
    const leftAlone: PlacementConflict[] = [];
    for (const skill of skills) {
      if (await isOnIn(skill, target)) continue;
      const plan = await planPlacement(
        target,
        skill.name,
        replacing.find(({ skillName }) => skillName === skill.name)?.version
      );
      if (plan.conflict) {
        leftAlone.push(plan.conflict);
        continue;
      }
      const { copy, placed } = await planLibraryCopy(skill, target, plan.mode);
      copies.push(copy);
      placedSkills.push(placed);
    }
    if (copies.length > 0) await library.place(copies, placedSkills);
    return { turnedOn: placedSkills.map(({ name }) => name), leftAlone };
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
            throw modifiedCopyError(target, skillName);
          copies.push({
            parentFolder: target.skillsFolder,
            skillName,
            files,
            mode: updateTargetCopy(
              skillName,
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
      return turns.withTargets(async (snapshot, catchUp) => {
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
          for (const skill of snapshot.manifest.listSkills())
            if (await isOnIn(skill, current)) return current;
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
            `The Skills in ${target.name} changed while you were deciding. Check them and try again.`
          );
        }
        const removal = await turnOff(
          snapshot.manifest.listSkills(),
          target,
          library
        );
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
          ...removal,
        };
      });
    },

    chooseTargetSkills(targetId, choice) {
      return turns.changeLibrary(async (snapshot, library) => {
        const target = await requireEnabledTarget(targetId, snapshot);
        await library.catchUp(target);
        await targetSettings.saveSkillChoice(target.id, choice);
        try {
          return await turnOn(
            snapshot.manifest
              .listSkills()
              .filter(({ source }) => choiceCovers(choice, source.repository)),
            target,
            library
          );
        } catch (error) {
          await targetSettings.saveSkillChoice(target.id, target.skillChoice);
          throw error;
        }
      });
    },

    saveSkillChoice(targetId, choice) {
      return turns.changeLibrary(async (snapshot) => {
        const target = await requireEnabledTarget(targetId, snapshot);
        await targetSettings.saveSkillChoice(target.id, choice);
      });
    },

    turnOnSkills({ targetId, skillNames, replacing }) {
      return turns.changeLibrary(async (snapshot, library) => {
        const target = await requireEnabledTarget(targetId, snapshot);
        await library.catchUp(target);
        return turnOn(
          [...new Set(skillNames)].map((name) =>
            requireSkill(snapshot.manifest, name)
          ),
          target,
          library,
          replacing
        );
      });
    },

    turnOffSkills({ targetId, skillNames, previousChoice }) {
      return turns.changeLibrary(async (snapshot, library) => {
        const target = await requireEnabledTarget(targetId, snapshot);
        const { keptModifiedCopies } = await turnOff(
          snapshot.manifest
            .listSkills()
            .filter(({ name }) => skillNames.includes(name)),
          target,
          library
        );
        if (previousChoice !== undefined)
          await targetSettings.saveSkillChoice(
            target.id,
            previousChoice ?? undefined
          );
        return { keptModifiedCopies };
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
          replacing = {},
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
            const agreedVersion = replacing[target.id];
            const { conflict, mode } = await planPlacement(
              target,
              name,
              agreedVersion
            );
            if (conflict?.kind === "blocked")
              throw new Error(conflict.explanation);
            if (!mode)
              throw agreedVersion === undefined
                ? new Error(
                    `${target.name} already has its own Skill named ${name}, and Loadout won't overwrite it unless you choose to.`
                  )
                : changedSinceAgreed(target, name);
            if (agreedVersion !== undefined && mode === "create") {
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
      return turns.look(async (snapshot, enabledTargets) => {
        const { manifest } = snapshot;
        const [skills, targets, unmanagedSkills] = await Promise.all([
          describeLibrarySkills(manifest.listSkills(), enabledTargets),
          describeTargets(snapshot),
          scanUnmanagedSkills(enabledTargets, manifest),
        ]);
        return { skills, targets, unmanagedSkills };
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
        const changed = async (): Promise<SkillTargetOutcome> => ({
          kind: "changed",
          skill: await describeChangedSkill(skill.name, snapshot),
        });
        if (change.active) {
          if (await isOnIn(skill, target)) return changed();
          const plan = await planPlacement(
            target,
            skill.name,
            change.replacing
          );
          if (plan.conflict?.kind === "blocked")
            throw new Error(plan.conflict.explanation);
          if (plan.conflict)
            return { kind: "unmanaged-skill", version: plan.conflict.version };
          await placeLibraryCopy(skill, target, plan.mode, library);
          return changed();
        }
        if (!isPlacedIn(skill, target.id)) return changed();
        if (change.deleteModifiedCopy) {
          await removeSkillFolder(join(target.skillsFolder, skill.name));
          await library.removePlacement(skill.name, target.id);
          return changed();
        }
        const outcome = await removeSyncedSkillFolder(
          target.skillsFolder,
          skill.name,
          requirePlacement(skill, target).contentHash
        );
        if (outcome === "modified") return { kind: "modified-copy" };
        await library.removePlacement(skill.name, target.id);
        return changed();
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

    restoreTargetCopy(restore) {
      return turns.changeLibrary(async (snapshot, library) => {
        const { skill, target } = await resolveSkillInTarget(
          restore,
          snapshot,
          library
        );
        const copy = await checkPlacedCopy(skill, target);
        if (copy === "modified" && !restore.overwriteModifiedCopy) {
          throw modifiedCopyError(target, skill.name);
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

    findPlacementConflicts(skillNames, targetIds) {
      return turns.withTargets(async (snapshot) => {
        const selected = (await listEnabledTargets(snapshot)).filter((target) =>
          targetIds.includes(target.id)
        );
        const conflicts: PlacementConflict[] = [];
        for (const skillName of new Set(skillNames)) {
          if (!isValidSkillName(skillName)) {
            continue;
          }
          const managed = snapshot.manifest.findSkill(skillName);
          for (const target of selected) {
            if (managed && isPlacedIn(managed, target.id)) continue;
            const conflict = await findConflict(target, skillName);
            if (conflict) conflicts.push(conflict);
          }
        }
        return conflicts;
      });
    },

    async openUnmanagedSkillFolder(reference) {
      const { folder } = await turns.withTargets((snapshot) =>
        findUnmanagedSkill(reference, snapshot)
      );
      await fileManager.openFolder(folder);
    },

    removeUnmanagedSkill(reference) {
      return turns.withTargets(async (snapshot) => {
        const { folder } = await findUnmanagedSkill(reference, snapshot);
        await removeSkillFolder(folder);
      });
    },
  };
}
