import { join } from "node:path";
import { messageOf } from "../../shared/error-message";
import type { BuiltInTargetId, Target } from "../api";
import type { HostEnvironment } from "../host-environment";
import { createSerialQueue } from "../serial-queue";
import { hashSkillFiles } from "../skills/skill-content-hash";
import {
  placeSkillFolder,
  readSkillFolder,
  type SkillFolderPlacement,
  type SkillFolderPlacementMode,
} from "../skills/skill-folder";
import type { SkillFile } from "../sources/source-adapter";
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

// Brings a Target's outdated copies up to date with the Library.
type CatchUp = (target: Target) => Promise<void>;

// How an operation writes the Library manifest. Only changeLibrary hands it out.
export interface LibraryWriter {
  catchUp: CatchUp;
  // Places every copy and records the Skills, or puts everything back.
  place(copies: PlannedCopy[], skills: ManagedSkill[]): Promise<void>;
  removePlacement(skillName: string, targetId: BuiltInTargetId): Promise<void>;
  removeSkill(skillName: string): Promise<void>;
}

// The Library and its Targets change one turn at a time. Each turn starts by
// reading which Targets Loadout may write to, so its work never has to.
export interface LibraryTurns {
  readonly libraryFolder: string;
  // Reads the manifest without waiting for a turn.
  readManifest(): Promise<LibraryManifest>;
  // Catches enabled Targets up before looking at them. The working folders of
  // an earlier change are gone by then, so they never look like Skills.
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
): Promise<void> {
  const placements: SkillFolderPlacement[] = [];
  try {
    for (const { parentFolder, skillName, files, mode } of plannedCopies) {
      placements.push(
        await placeSkillFolder(parentFolder, skillName, files, mode)
      );
    }
    // Placing the rest took time. Nothing is deleted until this passes.
    for (const { verifyAgain } of placements) await verifyAgain?.();
    await recordPlacements(placements);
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

  async function readSnapshot(): Promise<TargetSnapshot> {
    const resolvedTargets = resolveBuiltInTargets(host);
    const [settings, manifest, clashes] = await Promise.all([
      targetSettings.read(),
      manifestFile.read(),
      detectSkillsFolderClashes(resolvedTargets, host, dataDir),
    ]);
    return { resolvedTargets, settings, manifest, clashes };
  }

  function place(copies: PlannedCopy[], skills: ManagedSkill[]) {
    return placeCopies(copies, (placements) =>
      manifestFile.saveSkills(
        skills.map((skill) => ({
          ...skill,
          placements: skill.placements.map((placement) => {
            const index = copies.findIndex(
              ({ skillName, targetId }) =>
                skillName === skill.name && targetId === placement.targetId
            );
            return { ...placement, ...placements[index]?.placed };
          }),
        }))
      )
    );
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
    const copies: PlannedCopy[] = [];
    const refreshed: ManagedSkill[] = [];
    for (const skill of snapshot.manifest.listSkills()) {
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
        targetId: target.id,
        parentFolder: target.skillsFolder,
        skillName: skill.name,
        files,
        mode: updateTargetCopy(skill.name, { ...placement }),
      });
      placement.contentHash = skill.contentHash;
      delete placement.executables;
      refreshed.push(skill);
    }
    if (copies.length > 0) await place(copies, refreshed);
  }

  return {
    libraryFolder,
    readManifest: manifestFile.read,
    // Targets also become available again without a choice in Loadout, such as
    // when a clash is resolved or an AI tool comes back. A Skill whose Library
    // copy can't be verified stays as placed until a later look.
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
