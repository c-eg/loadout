import { lstat, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { messageOf } from "../../shared/error-message";
import type { BuiltInTargetId, OutdatedCopies, Target } from "../api";
import type { HostEnvironment } from "../host-environment";
import { createSerialQueue } from "../serial-queue";
import { IncompleteRecoveryError } from "../skills/folder-contents";
import { hashSkillFiles, isOsMetadataFile } from "../skills/skill-content-hash";
import {
  checkCopyFolder,
  placeSkillFolder,
  readSkillFolder,
  reasonOf,
  UnstorableSkillError,
  type SkillFolderPlacement,
  type SkillFolderPlacementMode,
} from "../skills/skill-folder";
import type { SkillFile } from "../sources/source-adapter";
import { isMissingPathError } from "../storage/missing-path";
import { findEntry } from "../targets/placement-check";
import { detectSkillsFolderClashes } from "../targets/skills-folder-clashes";
import { checkPlacedCopy, updateTargetCopy } from "../targets/target-copies";
import type { TargetSettingsFile } from "../targets/target-settings-file";
import {
  findDataFolderClash,
  listEnabledTargets,
  resolveBuiltInTargets,
  type TargetSnapshot,
} from "../targets/target-snapshot";
import {
  openLibraryManifestFile,
  placementIn,
  type LibraryManifest,
  type ManagedSkill,
} from "./library-manifest-file";

export interface PlannedCopy {
  // Absent for the Library's own copy.
  targetId?: BuiltInTargetId;
  parentFolder: string;
  skillName: string;
  files: SkillFile[];
  mode: SkillFolderPlacementMode;
}

// Files something saved to a copy, or held on to, just as Loadout deleted it.
export interface Leftover {
  skillName: string;
  targetId: BuiltInTargetId;
  folder: string;
}

interface OutdatedCopy {
  skill: ManagedSkill;
  mode: SkillFolderPlacementMode;
}

// How long copies that can't catch up may hold up the Library. Windows locks
// take seconds each to give up on. Copies that do catch up take what they need.
const stuckLimitMs = 10_000;

// The Library's own copy of a Skill can't be read, or isn't as Loadout placed it.
class LibraryCopyError extends Error {}

// Brings a Target's outdated copies up to date with the Library.
type CatchUp = (target: Target) => Promise<unknown>;

// How an operation writes the Library manifest. Only changeLibrary hands it out.
export interface LibraryWriter {
  catchUp: CatchUp;
  // Places every copy and records the Skills, or puts everything back.
  place(copies: PlannedCopy[], skills: ManagedSkill[]): Promise<void>;
  // Refuses if its files changed outside Loadout.
  readLibraryCopy(skill: ManagedSkill): Promise<SkillFile[]>;
  removePlacement(skillName: string, targetId: BuiltInTargetId): Promise<void>;
  removeSkill(skillName: string): Promise<void>;
}

// The Library and its Targets change one turn at a time. Each turn starts by
// reading which Targets Loadout may write to, so its work never has to.
export interface LibraryTurns {
  readonly libraryFolder: string;
  // Reads the manifest without waiting for a turn.
  readManifest(): Promise<LibraryManifest>;
  // What is still there of the copies replaced since Loadout opened.
  findLeftovers(): Promise<Leftover[]>;
  // What happened to the user's files since Loadout opened that no change they
  // made could tell them, such as in the background.
  readonly warnings: readonly string[];
  warn(message: string): void;
  // Catches enabled Targets up before looking at them. The working folders of
  // an earlier change are gone by then, so they never look like Skills. Only
  // leftovers do.
  look<T>(
    work: (
      snapshot: TargetSnapshot,
      enabledTargets: Target[],
      outdated: OutdatedCopies[]
    ) => Promise<T>
  ): Promise<T>;
  // Refuses while a Skills Folder overlaps Loadout's data folder, which also
  // holds saved preferences.
  changeLibrary<T>(
    work: (snapshot: TargetSnapshot, library: LibraryWriter) => Promise<T>
  ): Promise<T>;
  // Works with Targets as they are. An overlap elsewhere doesn't stop it, so
  // the user can still choose which AI tools Loadout manages. Catching a Target
  // up is a separate step that waits for the overlap to clear.
  withTargets<T>(
    work: (snapshot: TargetSnapshot, catchUp: CatchUp) => Promise<T>
  ): Promise<T>;
  // Drops the save during an overlap. For records Loadout can do without.
  saveIfWritable(save: () => Promise<void>): Promise<void>;
  // Waits for earlier turns, without looking at any Target.
  afterChanges<T>(work: () => Promise<T>): Promise<T>;
}

async function placeCopies(
  plannedCopies: PlannedCopy[],
  recordPlacements: (placements: SkillFolderPlacement[]) => Promise<void>
): Promise<SkillFolderPlacement[]> {
  const placements: SkillFolderPlacement[] = [];
  try {
    for (const copy of plannedCopies) {
      const { parentFolder, skillName, files, mode, targetId } = copy;
      placements.push(
        await placeSkillFolder(parentFolder, skillName, files, mode, !targetId)
      );
    }
    // Placing the rest took time.
    for (const { verifyAgain } of placements) await verifyAgain?.();
    await recordPlacements(placements);
  } catch (error) {
    const results = await Promise.allSettled(
      placements.map((placement) => placement.rollBack())
    );
    const failures: string[] = [];
    for (const [index, result] of results.entries()) {
      if (result.status === "fulfilled") continue;
      const { folder, displacedFolder } = placements[index]!;
      const original =
        displacedFolder && (await findEntry(displacedFolder))
          ? ` Original preserved at ${displacedFolder}.`
          : "";
      failures.push(`${folder} (${messageOf(result.reason)})${original}`);
    }
    if (failures.length > 0) {
      throw new IncompleteRecoveryError(
        `${messageOf(error)} Recovery incomplete for ${failures.join(", ")}`,
        { cause: error }
      );
    }
    throw error;
  }
  return placements;
}

// A disabled, paused or undetected Target keeps its last placement hash.
// Only a copy that still matches that placement can safely catch up with
// the Library once the Target is available again.
async function findOutdated(
  { manifest }: TargetSnapshot,
  target: Target
): Promise<OutdatedCopy[]> {
  const found: OutdatedCopy[] = [];
  for (const skill of manifest.listSkills()) {
    const placement = placementIn(skill, target.id);
    if (!placement) continue;
    const { treeSha = skill.source.treeSha } = placement;
    if (
      placement.contentHash === skill.contentHash &&
      treeSha === skill.source.treeSha
    )
      continue;
    if ((await checkPlacedCopy(skill, target)) !== "synced") continue;
    const mode = updateTargetCopy(skill.name, { ...placement });
    found.push({ skill, mode });
  }
  return found;
}

export function createLibraryTurns({
  dataDir,
  host,
  targetSettings,
}: {
  dataDir: string;
  host: HostEnvironment;
  targetSettings: TargetSettingsFile;
}): LibraryTurns {
  const manifestFile = openLibraryManifestFile(
    join(dataDir, "library.json"),
    host.sandboxTargetsDir ? "sandbox" : "real"
  );
  const libraryFolder = join(dataDir, "library");
  const takeTurn = createSerialQueue();
  const leftovers: Leftover[] = [];
  const warnings: string[] = [];
  // Copies that couldn't catch up at the last look, by Target and Skill.
  const stuck = new Set<string>();

  async function readSnapshot(): Promise<TargetSnapshot> {
    const resolvedTargets = resolveBuiltInTargets(host);
    const [settings, manifest, clashes] = await Promise.all([
      targetSettings.read(),
      manifestFile.read(),
      detectSkillsFolderClashes(resolvedTargets, host, dataDir),
    ]);
    return { resolvedTargets, settings, manifest, clashes };
  }

  // Once the manifest is saved, the change is made. Nothing is put back after
  // that. Then it brings the Skills it is given up to date too, because the
  // snapshot of the turn can share them.
  async function place(copies: PlannedCopy[], skills: ManagedSkill[]) {
    const placements = await placeCopies(copies, async (placed) => {
      const recorded = skills.map((skill) => ({
        ...skill,
        placements: skill.placements.map((placement) => ({ ...placement })),
      }));
      for (const [index, { skillName, targetId }] of copies.entries()) {
        const skill = recorded.find(({ name }) => name === skillName)!;
        const files = placed[index]!.placed;
        if (targetId)
          Object.assign(placementIn(skill, targetId)!, files, {
            treeSha: skill.source.treeSha,
          });
        else Object.assign(skill, files);
      }
      await manifestFile.saveSkills(recorded);
      for (const [index, skill] of skills.entries())
        Object.assign(skill, recorded[index]);
    });
    for (const [index, { skillName, targetId }] of copies.entries()) {
      const { displacedFolder, finish } = placements[index]!;
      const finished = await finish().catch((error: unknown) => {
        warnings.push(messageOf(error));
        return false;
      });
      if (!finished)
        leftovers.push({
          skillName,
          targetId: targetId!,
          folder: displacedFolder!,
        });
    }
  }

  // Refuses if its files changed outside Loadout. Nobody chose those, so they
  // never spread to a Target.
  async function readLibraryCopy(skill: ManagedSkill): Promise<SkillFile[]> {
    const folder = join(libraryFolder, skill.name);
    const files = await readSkillFolder(folder).catch((error: unknown) => {
      throw new LibraryCopyError(
        `Loadout couldn't read ${skill.name} in your Library: ${messageOf(error)}`,
        { cause: error }
      );
    });
    // These are the files that get copied, so check these, not only the folder.
    const { executeBits } = skill;
    const asPlaced =
      hashSkillFiles(files) === skill.contentHash &&
      files.every(
        ({ path, executable }) =>
          !executeBits ||
          isOsMetadataFile(basename(path)) ||
          executable === Object.hasOwn(executeBits, path)
      );
    if (!asPlaced || (await checkCopyFolder(folder, skill)) !== "synced")
      throw new LibraryCopyError(
        `The Library copy of ${skill.name} changed outside Loadout. Check its files and try again.`
      );
    return files;
  }

  async function planCatchUp({ skill, mode }: OutdatedCopy, target: Target) {
    return {
      targetId: target.id,
      parentFolder: target.skillsFolder,
      skillName: skill.name,
      files: await readLibraryCopy(skill),
      mode,
    } satisfies PlannedCopy;
  }

  // Returns the copies that stay as placed until a later look. One of them never
  // stops the others, or the Library from opening. During a data folder clash
  // nothing changes, and a later look catches the Target up.
  async function catchUp(
    snapshot: TargetSnapshot,
    target: Target
  ): Promise<OutdatedCopies[]> {
    if (findDataFolderClash(snapshot)) return [];
    const { id, name } = target;
    const left = new Map<string, string[]>();
    const leave = (reason: string, skillName: string) =>
      left.set(reason, [...(left.get(reason) ?? []), skillName]);
    // The ones that were stuck go last, so they can't keep the others waiting at
    // every look.
    const key = ({ skill }: OutdatedCopy) => `${id}/${skill.name}`;
    const all = await findOutdated(snapshot, target);
    let stuckMs = 0;
    for (const outdated of [
      ...all.filter((copy) => !stuck.has(key(copy))),
      ...all.filter((copy) => stuck.has(key(copy))),
    ]) {
      const { skill } = outdated;
      if (stuckMs > stuckLimitMs) {
        leave(
          "other copies there took too long. It tries again later.",
          skill.name
        );
        continue;
      }
      const startedAt = Date.now();
      try {
        await place([await planCatchUp(outdated, target)], [skill]);
        stuck.delete(key(outdated));
      } catch (error) {
        stuckMs += Date.now() - startedAt;
        stuck.add(key(outdated));
        if (error instanceof IncompleteRecoveryError) {
          warnings.push(
            `Loadout couldn't bring ${skill.name} up to date in ${name}. ${error.message}`
          );
          continue;
        }
        // Edited just now, so it is left alone like any other edited copy.
        if ((await checkPlacedCopy(skill, target)) !== "synced") continue;
        const isAboutSkill =
          error instanceof UnstorableSkillError ||
          error instanceof LibraryCopyError;
        leave(isAboutSkill ? messageOf(error) : reasonOf(error), skill.name);
      }
    }
    return [...left].map(([reason, skillNames]) => ({
      skillNames,
      target: { id, name },
      reason,
    }));
  }

  // For a choice that is undone if this fails, so all of them change or none.
  // Only a Skill the Target's drive can't keep is left out, for a later look to
  // explain.
  async function catchUpTogether(snapshot: TargetSnapshot, target: Target) {
    if (findDataFolderClash(snapshot)) return;
    let plans: { skill: ManagedSkill; copy: PlannedCopy }[] = [];
    for (const outdated of await findOutdated(snapshot, target))
      plans.push({
        skill: outdated.skill,
        copy: await planCatchUp(outdated, target),
      });
    while (plans.length > 0) {
      try {
        return await place(
          plans.map(({ copy }) => copy),
          plans.map(({ skill }) => skill)
        );
      } catch (error) {
        if (!(error instanceof UnstorableSkillError)) throw error;
        plans = plans.filter(({ skill }) => skill.name !== error.skillName);
      }
    }
  }

  return {
    libraryFolder,
    readManifest: manifestFile.read,
    warnings,
    warn(message) {
      warnings.push(message);
    },
    async findLeftovers() {
      const found = [];
      for (const leftover of leftovers) {
        const { folder } = leftover;
        const isGone = await lstat(folder).then(
          () => false,
          isMissingPathError
        );
        // Nothing is left in an empty folder. A link counts, wherever it leads,
        // and so does whatever Loadout can't look into.
        const isEmpty =
          (await findEntry(folder)) === "folder" &&
          (await readdir(folder).catch(() => [folder])).length === 0;
        if (!isGone && !isEmpty) found.push(leftover);
      }
      return found;
    },
    // Targets also become available again without a choice in Loadout, such as
    // when a clash is resolved or an AI tool comes back.
    look(work) {
      return takeTurn(async () => {
        const snapshot = await readSnapshot();
        const enabledTargets = await listEnabledTargets(snapshot);
        const outdated: OutdatedCopies[] = [];
        for (const target of enabledTargets) {
          outdated.push(...(await catchUp(snapshot, target)));
        }
        return work(snapshot, enabledTargets, outdated);
      });
    },
    changeLibrary(work) {
      return takeTurn(async () => {
        const snapshot = await readSnapshot();
        const clash = findDataFolderClash(snapshot);
        if (clash) throw new Error(clash.explanation);
        return work(snapshot, {
          catchUp: (target) => catchUp(snapshot, target),
          place,
          readLibraryCopy,
          removePlacement: manifestFile.removePlacement,
          removeSkill: manifestFile.removeSkill,
        });
      });
    },
    withTargets(work) {
      return takeTurn(async () => {
        const snapshot = await readSnapshot();
        return work(snapshot, (target) => catchUpTogether(snapshot, target));
      });
    },
    saveIfWritable(save) {
      return takeTurn(async () => {
        if (findDataFolderClash(await readSnapshot())) return;
        await save();
      });
    },
    afterChanges: takeTurn,
  };
}
