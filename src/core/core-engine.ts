import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { gitHubSourceUrl } from "../shared/source-location";
import type {
  ActiveTarget,
  CoreEngine,
  FolderVersion,
  GitHubAccount,
  InstallSkillRequest,
  LibraryOverview,
  LibrarySkill,
  PlacementConflict,
  SkillTargetOutcome,
  SkillTargetsOutcome,
  SkillUpdateOutcome,
  SkillUpdateRequest,
  Target,
  TargetCleanup,
  TargetCopyReference,
  TargetReference,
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
import { IncompleteRecoveryError } from "./skills/folder-contents";
import {
  isSkillFolder,
  removeFolderIf,
  removeSkillFolder,
  UnstorableSkillError,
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
  isAsReviewed,
  replaceAsReviewed,
  reviewedVersion,
} from "./targets/placement-check";
import { openTargetSettingsFile } from "./targets/target-settings-file";
import {
  checkPlacedCopy,
  removeTargetCopy,
  requireEditsVersion,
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

interface Place {
  skill: ManagedSkill;
  target: Target;
  // The Unmanaged Skill the user agreed to replace there.
  agreedVersion?: FolderVersion;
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
  const { skills } = await findUnmanagedSkills(target, snapshot.manifest);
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
        if (!target) return { id, name, copy: "not-checked" };
        const copy = await checkPlacedCopy(skill, target);
        if (copy !== "modified") return { id, name, copy };
        const folder = join(target.skillsFolder, skill.name);
        const version = await reviewedVersion(folder, skill);
        return { id, name, copy, ...(version && { version }) };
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
): Promise<Pick<LibraryOverview, "unmanagedSkills" | "unseen">> {
  const unseen: NonNullable<LibraryOverview["unseen"]> = [];
  const found = await Promise.all(
    targets.map(async (target) => {
      const targetId = target.id;
      try {
        const { skills, unseen: names } = await findUnmanagedSkills(
          target,
          manifest
        );
        unseen.push(...names.map((skillName) => ({ targetId, skillName })));
        return skills;
      } catch {
        unseen.push({ targetId });
        return [];
      }
    })
  );
  return { unmanagedSkills: found.flat(), ...(unseen.length && { unseen }) };
}

// A conflict leaves what is in the way alone until the user agrees to replace it
// as it is now.
async function planPlacement(
  target: Target,
  skillName: string,
  agreedVersion: FolderVersion | undefined,
  skill?: ManagedSkill
): Promise<
  | { mode: SkillFolderPlacementMode; conflict?: undefined }
  | { mode?: undefined; conflict: PlacementConflict }
> {
  const conflict = await findConflict(target, skillName, skill);
  if (!conflict) return { mode: "create" };
  return conflict.kind === "unmanaged-skill" &&
    conflict.version === agreedVersion
    ? { mode: replaceAsReviewed(target, skillName, agreedVersion, skill) }
    : { conflict };
}

// A Missing copy counts as off, so turning the Skill on puts it back.
async function isOnIn(skill: ManagedSkill, target: Target): Promise<boolean> {
  return (
    isPlacedIn(skill, target.id) &&
    (await checkPlacedCopy(skill, target)) !== "missing"
  );
}

async function planLibraryCopy(
  skill: ManagedSkill,
  target: Target,
  mode: SkillFolderPlacementMode,
  library: LibraryWriter
): Promise<{ copy: PlannedCopy; placed: ManagedSkill }> {
  const files = await library.readLibraryCopy(skill);
  const placement = { targetId: target.id, contentHash: skill.contentHash };
  const others = skill.placements.filter(
    ({ targetId }) => targetId !== target.id
  );
  return {
    copy: {
      targetId: target.id,
      parentFolder: target.skillsFolder,
      skillName: skill.name,
      files,
      mode,
    },
    placed: { ...skill, placements: [...others, placement] },
  };
}

// Places every copy together, so a failure turns none of them on.
async function turnOn(
  places: Place[],
  library: LibraryWriter
): Promise<{ turnedOn: Place[]; leftAlone: PlacementConflict[] }> {
  const copies: PlannedCopy[] = [];
  const placedSkills = new Map<string, ManagedSkill>();
  const turnedOn: Place[] = [];
  const leftAlone: PlacementConflict[] = [];
  for (const place of places) {
    const { skill, target, agreedVersion } = place;
    if (await isOnIn(skill, target)) continue;
    const plan = await planPlacement(target, skill.name, agreedVersion, skill);
    if (plan.conflict) {
      leftAlone.push(plan.conflict);
      continue;
    }
    const { copy, placed } = await planLibraryCopy(
      placedSkills.get(skill.name) ?? skill,
      target,
      plan.mode,
      library
    );
    copies.push(copy);
    placedSkills.set(skill.name, placed);
    turnedOn.push(place);
  }
  if (copies.length) await library.place(copies, [...placedSkills.values()]);
  return { turnedOn, leftAlone };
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
    if (!isPlacedIn(skill, target.id)) continue;
    const outcome = await removeTargetCopy(skill, target);
    if (outcome === "kept") {
      keptModifiedCopies.push(skill.name);
      continue;
    }
    await library.removePlacement(skill.name, target.id);
    if (outcome === "removed") removedSkills.push(skill.name);
  }
  return { removedSkills, keptModifiedCopies };
}

// Undefined if there are edits the user hasn't decided about. Nobody is there
// to ask during an automatic update, so that leaves edited copies alone and
// updates the rest.
async function planUpdate(
  skill: ManagedSkill,
  { edits }: SkillUpdateRequest,
  targets: Target[],
  mode: "manual" | "automatic"
): Promise<
  | {
      replaced: { target: Target; mode: SkillFolderPlacementMode }[];
      kept: TargetReference[];
    }
  | undefined
> {
  const replaced: { target: Target; mode: SkillFolderPlacementMode }[] = [];
  const kept: TargetReference[] = [];
  for (const target of targets) {
    const placement = placementIn(skill, target.id);
    if (!placement) continue;
    const copy = await checkPlacedCopy(skill, target);
    if (copy === "synced")
      replaced.push({
        target,
        mode: updateTargetCopy(skill.name, placement),
      });
    // A deleted copy stays off.
    if (copy !== "modified" || mode === "automatic") continue;
    const agreed = edits?.copies.find(({ targetId }) => targetId === target.id);
    if (!agreed) return undefined;
    if (edits?.answer === "keep") {
      kept.push({ id: target.id, name: target.name });
      continue;
    }
    const version = await requireEditsVersion(skill, target);
    if (version !== agreed.version) return undefined;
    replaced.push({
      target,
      mode: replaceAsReviewed(target, skill.name, version, skill),
    });
  }
  return { replaced, kept };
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

  // Undefined if Loadout is closing, or automatic updates were turned off.
  type Applied = SkillUpdateOutcome | undefined;
  const applying = new Set<Promise<Applied>>();

  async function applyUpdates(
    requests: SkillUpdateRequest[],
    mode: "manual" | "automatic",
    adapter: SourceAdapter
  ): Promise<Applied> {
    if (quitting) return undefined;
    const update = downloadAndPlace(requests, mode, adapter);
    applying.add(update);
    try {
      return await update;
    } finally {
      applying.delete(update);
    }
  }

  async function autoApply(
    ...[requests, ...rest]: Parameters<typeof applyUpdates>
  ): Promise<number> {
    try {
      return (await applyUpdates(requests, ...rest)) ? requests.length : 0;
    } catch (error) {
      // The check only says that it stopped.
      if (error instanceof IncompleteRecoveryError) turns.warn(error.message);
      throw error;
    }
  }

  async function downloadAndPlace(
    requests: SkillUpdateRequest[],
    mode: "manual" | "automatic",
    adapter: SourceAdapter
  ): Promise<Applied> {
    const updates = await libraryUpdates;
    const downloads = await updates.download(requests, mode, adapter);
    return turns.changeLibrary(async (snapshot, library) => {
      if (
        mode === "automatic" &&
        !(await updateSettings.getUpdateSettings()).autoApplyUpdates
      )
        return undefined;
      const targets = await listEnabledTargets(snapshot);
      const copies: PlannedCopy[] = [];
      const skills: ManagedSkill[] = [];
      const keptModifiedCopies: TargetReference[] = [];
      for (const download of downloads) {
        const { request, source, files, description, contentHash } = download;
        const skill = snapshot.manifest.findSkill(request.skillName);
        if (!skill)
          throw new Error(`${request.skillName} is no longer in the Library.`);
        updates.requireUpdate(skill, request.commitSha);
        const plan = await planUpdate(skill, request, targets, mode);
        if (!plan) return { kind: "undecided" };
        const { replaced, kept } = plan;
        copies.push(
          {
            parentFolder: turns.libraryFolder,
            skillName: skill.name,
            files,
            mode: "restore",
          },
          ...replaced.map(({ target, mode: how }) => ({
            targetId: target.id,
            parentFolder: target.skillsFolder,
            skillName: skill.name,
            files,
            mode: how,
          }))
        );
        skills.push({
          ...skill,
          source,
          description,
          contentHash,
          placements: skill.placements
            .filter(({ targetId }) => !kept.some(({ id }) => id === targetId))
            .map((placement) => ({ ...placement })),
        });
        keptModifiedCopies.push(...kept);
      }
      await library.place(copies, skills);
      for (const { name } of skills) updates.forget(name);
      return { kind: "updated", keptModifiedCopies };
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
          throw new Error(`There's no folder at ${skillsFolder} yet.`, {
            cause: error,
          });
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
            await targetSettings
              .saveEnabledChoice(target.id, false)
              .catch(() => {});
            throw error;
          }
        }
        return target;
      });
    },

    removeManagedSkillsFromTarget({
      targetId,
      disableTarget = false,
      expectedSkills,
    }) {
      return turns.changeLibrary(async (snapshot, library) => {
        const target = await requireEnabledTarget(targetId, snapshot);
        const on: ManagedSkill[] = [];
        const missing: ManagedSkill[] = [];
        for (const skill of snapshot.manifest.listSkills()) {
          if (!isPlacedIn(skill, target.id)) continue;
          ((await isOnIn(skill, target)) ? on : missing).push(skill);
        }
        if (
          expectedSkills &&
          (on.length !== expectedSkills.length ||
            on.some(({ name }) => !expectedSkills.includes(name)))
        ) {
          throw new Error(
            `The Skills in ${target.name} changed while you were deciding. Check them and try again.`
          );
        }
        for (const { name } of missing)
          await library.removePlacement(name, target.id);
        const removal = await turnOff(on, target, library);
        // Modified copies keep their placements, so they stay protected if
        // the Target is enabled again.
        const settings = disableTarget
          ? await targetSettings.saveEnabledChoice(target.id, false)
          : snapshot.settings;
        return {
          target: await describeTarget(
            resolveTargetById(snapshot.resolvedTargets, target.id),
            { ...snapshot, settings }
          ),
          ...removal,
        };
      });
    },

    turnOnSkills({ targetId, skillNames, replacing = [] }) {
      return turns.changeLibrary(async (snapshot, library) => {
        const target = await requireEnabledTarget(targetId, snapshot);
        await library.catchUp(target);
        const { turnedOn, leftAlone } = await turnOn(
          [...new Set(skillNames)].map((name) => ({
            skill: requireSkill(snapshot.manifest, name),
            target,
            agreedVersion: replacing.find(({ skillName }) => skillName === name)
              ?.version,
          })),
          library
        );
        return { turnedOn: turnedOn.map(({ skill }) => skill.name), leftAlone };
      });
    },

    turnOffSkills({ targetId, skillNames }) {
      return turns.changeLibrary(async (snapshot, library) => {
        const target = await requireEnabledTarget(targetId, snapshot);
        const { keptModifiedCopies } = await turnOff(
          snapshot.manifest
            .listSkills()
            .filter(({ name }) => skillNames.includes(name)),
          target,
          library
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
              targetId: target.id,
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
            installation: randomUUID(),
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
      return (await libraryUpdates).check("manual", autoApply);
    },
    async checkForUpdatesIfDue() {
      return (await libraryUpdates).check("scheduled", autoApply);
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
      // Better to ask before a download than after it.
      const undecided = await turns.look(async ({ manifest }, targets) => {
        for (const request of requests) {
          const skill = manifest.findSkill(request.skillName);
          if (skill && !(await planUpdate(skill, request, targets, "manual")))
            return true;
        }
        return false;
      });
      if (undecided) return { kind: "undecided" };
      try {
        const outcome = await allowance.runSourceOperation(
          "manual",
          (adapter) => applyUpdates(requests, "manual", adapter)
        );
        if (!outcome) throw new Error("Loadout is closing.");
        return outcome;
      } catch (error) {
        if (error instanceof UnstorableSkillError) {
          const manifest = await turns.readManifest();
          const skill = manifest.findSkill(error.skillName);
          const { commitSha } = requests.find(
            ({ skillName }) => skillName === error.skillName
          )!;
          if (skill)
            await (await libraryUpdates).reject(skill, commitSha, error);
        }
        throw error;
      }
    },

    getLibraryOverview() {
      return turns.look(async (snapshot, enabledTargets, outdated) => {
        const { manifest } = snapshot;
        const [skills, targets, outside, leftovers] = await Promise.all([
          describeLibrarySkills(manifest.listSkills(), enabledTargets),
          describeTargets(snapshot),
          scanUnmanagedSkills(enabledTargets, manifest),
          turns.findLeftovers(),
        ]);
        const upToDate = (await libraryUpdates).isUpToDate(
          manifest.listSkills()
        );
        return {
          skills,
          targets,
          ...outside,
          ...(upToDate && { upToDate }),
          ...(outdated.length && { outdated }),
          ...(turns.warnings.length && { warnings: [...turns.warnings] }),
          ...(leftovers.length && {
            leftovers: leftovers.map(({ targetId: id, ...leftover }) => ({
              ...leftover,
              target: { id, name: targets.find((t) => t.id === id)!.name },
            })),
          }),
        };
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
          const {
            leftAlone: [conflict],
          } = await turnOn(
            [{ skill, target, agreedVersion: change.replacing }],
            library
          );
          if (conflict?.kind === "blocked")
            throw new Error(conflict.explanation);
          return conflict
            ? { kind: "unmanaged-skill", version: conflict.version }
            : changed();
        }
        if (!isPlacedIn(skill, target.id)) return changed();
        const outcome = await removeTargetCopy(skill, target, change.deleting);
        if (outcome === "kept")
          return {
            kind: "modified-copy",
            version: await requireEditsVersion(skill, target),
          };
        await library.removePlacement(skill.name, target.id);
        return changed();
      });
    },

    setSkillActiveInTargets({ skillName, targetIds, active }) {
      return turns.changeLibrary(async (snapshot, library) => {
        const skill = requireSkill(snapshot.manifest, skillName);
        const targets = await Promise.all(
          [...new Set(targetIds)].map((id) =>
            requireEnabledTarget(id, snapshot)
          )
        );
        for (const target of targets) await library.catchUp(target);
        if (active) {
          const { turnedOn, leftAlone } = await turnOn(
            targets.map((target) => ({ skill, target })),
            library
          );
          return {
            changed: turnedOn.map(({ target }) => target.id),
            leftAlone,
          };
        }
        const outcome: SkillTargetsOutcome = { changed: [], leftAlone: [] };
        for (const target of targets) {
          const { keptModifiedCopies } = await turnOff(
            [skill],
            target,
            library
          );
          const { id, name } = target;
          if (keptModifiedCopies.length)
            outcome.leftAlone.push({
              kind: "modified-copy",
              skillName,
              target: { id, name },
            });
          else outcome.changed.push(id);
        }
        return outcome;
      });
    },

    removeSkillFromLibrary(skillName, expectedTargetIds) {
      return turns.changeLibrary(async (snapshot, library) => {
        const skill = requireSkill(snapshot.manifest, skillName);
        const placedTargets = (await listEnabledTargets(snapshot)).filter(
          (target) => isPlacedIn(skill, target.id)
        );
        for (const target of placedTargets)
          if (
            expectedTargetIds?.includes(target.id) === false &&
            (await checkPlacedCopy(skill, target)) === "synced"
          )
            throw new Error(
              `That would now delete its copy in ${target.name} too. Check where it's on and try again.`
            );
        // Nor does a copy that comes back while the others are being deleted.
        const outcomes = [];
        for (const target of placedTargets)
          outcomes.push({
            target,
            outcome:
              expectedTargetIds?.includes(target.id) === false
                ? (await checkPlacedCopy(skill, target)) === "modified" &&
                  "kept"
                : await removeTargetCopy(skill, target),
          });
        await library.removeSkill(skill.name);
        (await libraryUpdates).forget(skill.name);
        await removeSkillFolder(join(turns.libraryFolder, skill.name));
        return {
          keptModifiedCopies: outcomes
            .filter(({ outcome }) => outcome === "kept")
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
        // Without its edits, there is nothing left to replace. A copy deleted
        // since stays off.
        if ((await checkPlacedCopy(skill, target)) === "modified") {
          const version = await requireEditsVersion(skill, target);
          if (version !== restore.replacing)
            return { kind: "modified-copy", version };
          const { copy, placed } = await planLibraryCopy(
            skill,
            target,
            replaceAsReviewed(target, skill.name, version, skill),
            library
          );
          await library.place([copy], [placed]);
        }
        return {
          kind: "changed",
          skill: await describeChangedSkill(skill.name, snapshot),
        };
      });
    },

    stopManagingTargetCopy(copy) {
      return turns.changeLibrary(async (snapshot, library) => {
        const { skill, target } = await resolveSkillInTarget(
          copy,
          snapshot,
          library
        );
        // A copy whose edits are gone is like any other again.
        if ((await checkPlacedCopy(skill, target)) === "modified")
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
            const conflict = await findConflict(target, skillName, managed);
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

    removeUnmanagedSkill({ agreedVersion, ...reference }) {
      return turns.withTargets(async (snapshot) => {
        const { name, folder } = await findUnmanagedSkill(reference, snapshot);
        if (agreedVersion !== undefined) {
          const outcome = await removeFolderIf(dirname(folder), name, (found) =>
            isAsReviewed(found, agreedVersion)
          );
          if (outcome !== "kept") return { kind: "removed" };
          // Then there is no Skill left to ask about.
          if (!(await isSkillFolder(folder)))
            throw new Error(
              `Something was saved in ${folder} as Loadout deleted it. That file is still there.`
            );
        }
        const version = await reviewedVersion(folder);
        if (version === undefined)
          throw new Error(
            `Loadout can't read everything in ${folder}, so it won't delete it. Delete that folder yourself instead.`
          );
        return { kind: "unmanaged-skill", version };
      });
    },
  };
}
