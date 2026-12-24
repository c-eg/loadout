import { join } from "node:path";
import { messageOf } from "../../shared/error-message";
import type { BuiltInTargetId, Target } from "../api";
import type { HostEnvironment } from "../host-environment";
import { createSerialQueue } from "../serial-queue";
import { hashSkillFiles } from "../skills/skill-content-hash";
import {
  checkCopyFolder,
  placeSkillFolder,
  readSkillFolder,
  UnstorableSkillError,
  type SkillFolderPlacement,
  type SkillFolderPlacementMode,
} from "../skills/skill-folder";
import type { SkillFile } from "../sources/source-adapter";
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

export function libraryCopyChanged({ name }: ManagedSkill): Error {
  return new Error(
    `The Library copy of ${name} changed outside Loadout. Check its files and try again.`
  );
}

// Brings a Target's outdated copies up to date with the Library.
type CatchUp = (target: Target) => Promise<void>;

// How an operation writes the Library manifest. Only changeLibrary hands it out.
export interface LibraryWriter {
  catchUp: CatchUp;
  // Places every copy and records the Skills, or puts everything back.
  place(copies: PlannedCopy[], skills: ManagedSkill[]): Promise<void>;
  // Undefined if its files changed outside Loadout.
  readLibraryCopy(skill: ManagedSkill): Promise<SkillFile[] | undefined>;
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
  // Catches enabled Targets up before looking at them. The working folders of
  // an earlier change are gone by then, so they never look like Skills. Only
  // leftovers do.
  look<T>(
    work: (snapshot: TargetSnapshot, enabledTargets: Target[]) => Promise<T>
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
    for (const { parentFolder, skillName, files, mode } of plannedCopies) {
      placements.push(
        await placeSkillFolder(parentFolder, skillName, files, mode)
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
      throw new Error(
        `${messageOf(error)} Recovery incomplete for ${failures.join(", ")}`,
        { cause: error }
      );
    }
    throw error;
  }
  return placements;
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

  async function readSnapshot(): Promise<TargetSnapshot> {
    const resolvedTargets = resolveBuiltInTargets(host);
    const [settings, manifest, clashes] = await Promise.all([
      targetSettings.read(),
      manifestFile.read(),
      detectSkillsFolderClashes(resolvedTargets, host, dataDir),
    ]);
    return { resolvedTargets, settings, manifest, clashes };
  }

  // Brings the Skills it is given up to date too, because the snapshot of the
  // turn can share them. Once the manifest is saved, the change is made. Nothing
  // is put back after that.
  async function place(copies: PlannedCopy[], skills: ManagedSkill[]) {
    const placements = await placeCopies(copies, (placed) => {
      for (const [index, { skillName, targetId }] of copies.entries()) {
        const skill = skills.find(({ name }) => name === skillName)!;
        const files = placed[index]!.placed;
        if (targetId)
          Object.assign(placementIn(skill, targetId)!, files, {
            treeSha: skill.source.treeSha,
          });
        else Object.assign(skill, files);
      }
      return manifestFile.saveSkills(skills);
    });
    const lost: unknown[] = [];
    for (const [index, { skillName, targetId }] of copies.entries()) {
      const { displacedFolder, finish } = placements[index]!;
      const finished = await finish().catch((error: unknown) => {
        lost.push(error);
        return false;
      });
      if (!finished)
        leftovers.push({
          skillName,
          targetId: targetId!,
          folder: displacedFolder!,
        });
    }
    if (lost.length) throw lost[0];
  }

  // Undefined if its files changed outside Loadout. Nobody chose those, so they
  // never spread to a Target.
  async function readLibraryCopy(
    skill: ManagedSkill
  ): Promise<SkillFile[] | undefined> {
    const folder = join(libraryFolder, skill.name);
    const files = await readSkillFolder(folder);
    // These are the files that get copied, so check these, not only the folder.
    const { executeBits } = skill;
    const asPlaced =
      hashSkillFiles(files) === skill.contentHash &&
      files.every(
        ({ path, executable }) =>
          !executeBits || executable === Object.hasOwn(executeBits, path)
      );
    return asPlaced && (await checkCopyFolder(folder, skill)) === "synced"
      ? files
      : undefined;
  }

  // A disabled, paused or undetected Target keeps its last placement hash.
  // Only a copy that still matches that placement can safely catch up with
  // the Library once the Target is available again. During a data folder
  // clash nothing changes, and a later look catches the Target up.
  async function catchUp(
    snapshot: TargetSnapshot,
    target: Target,
    unverifiedLibraryCopy: "fail" | "skip"
  ) {
    if (findDataFolderClash(snapshot)) return;
    let copies: PlannedCopy[] = [];
    let refreshed: ManagedSkill[] = [];
    for (const skill of snapshot.manifest.listSkills()) {
      const placement = placementIn(skill, target.id);
      if (!placement) continue;
      const { treeSha = skill.source.treeSha } = placement;
      if (
        placement.contentHash === skill.contentHash &&
        treeSha === skill.source.treeSha
      )
        continue;
      if ((await checkPlacedCopy(skill, target)) !== "synced") continue;
      const files = await readLibraryCopy(skill).catch((error: unknown) => {
        if (unverifiedLibraryCopy === "fail") throw error;
      });
      if (!files) {
        if (unverifiedLibraryCopy === "skip") continue;
        throw libraryCopyChanged(skill);
      }
      copies.push({
        targetId: target.id,
        parentFolder: target.skillsFolder,
        skillName: skill.name,
        files,
        mode: updateTargetCopy(skill.name, { ...placement }),
      });
      refreshed.push(skill);
    }
    while (copies.length > 0) {
      try {
        return await place(copies, refreshed);
      } catch (error) {
        if (!(error instanceof UnstorableSkillError)) throw error;
        // This Target's drive can't hold that version, so its copy stays too.
        const { skillName } = error;
        copies = copies.filter((copy) => copy.skillName !== skillName);
        refreshed = refreshed.filter(({ name }) => name !== skillName);
      }
    }
  }

  return {
    libraryFolder,
    readManifest: manifestFile.read,
    async findLeftovers() {
      const found = [];
      for (const leftover of leftovers)
        if (await findEntry(leftover.folder)) found.push(leftover);
      return found;
    },
    // Targets also become available again without a choice in Loadout, such as
    // when a clash is resolved or an AI tool comes back. A Skill that can't be
    // brought up to date there stays as placed until a later look.
    look(work) {
      return takeTurn(async () => {
        const snapshot = await readSnapshot();
        const enabledTargets = await listEnabledTargets(snapshot);
        for (const target of enabledTargets) {
          await catchUp(snapshot, target, "skip");
        }
        return work(snapshot, enabledTargets);
      });
    },
    changeLibrary(work) {
      return takeTurn(async () => {
        const snapshot = await readSnapshot();
        const clash = findDataFolderClash(snapshot);
        if (clash) throw new Error(clash.explanation);
        return work(snapshot, {
          catchUp: (target) => catchUp(snapshot, target, "skip"),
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
        return work(snapshot, (target) => catchUp(snapshot, target, "fail"));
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
