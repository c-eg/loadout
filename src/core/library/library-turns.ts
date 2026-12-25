import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { messageOf } from "../../shared/error-message";
import type { BuiltInTargetId, Target } from "../api";
import type { HostEnvironment } from "../host-environment";
import { createSerialQueue } from "../serial-queue";
import type { SkillFile } from "../sources/source-adapter";
import { isMissingPathError } from "../storage/missing-path";
import { findEntry } from "../targets/placement-check";
import { detectSkillsFolderClashes } from "../targets/skills-folder-clashes";
import type { TargetSettingsFile } from "../targets/target-settings-file";
import {
  findDataFolderClash,
  listEnabledTargets,
  resolveBuiltInTargets,
  type TargetSnapshot,
} from "../targets/target-snapshot";
import { createCatchUp } from "./catch-up";
import { readLibraryCopy } from "./library-copy";
import {
  openLibraryManifestFile,
  placementIn,
  type LibraryManifest,
  type ManagedSkill,
} from "./library-manifest-file";
import { placeCopies, type PlannedCopy } from "./place-copies";

// Files something saved to a copy, or held on to, just as Loadout deleted it.
export interface Leftover {
  skillName: string;
  targetId: BuiltInTargetId;
  folder: string;
}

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
      outdated: boolean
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
  function warn(message: string) {
    warnings.push(message);
  }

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
        warn(messageOf(error));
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

  const library = {
    place,
    readLibraryCopy: (skill: ManagedSkill) =>
      readLibraryCopy(join(libraryFolder, skill.name), skill),
    removePlacement: manifestFile.removePlacement,
    removeSkill: manifestFile.removeSkill,
  };
  const { catchUp, catchUpTogether } = createCatchUp({ ...library, warn });

  return {
    libraryFolder,
    readManifest: manifestFile.read,
    warnings,
    warn,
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
        let outdated = false;
        for (const target of enabledTargets) {
          if (await catchUp(snapshot, target)) outdated = true;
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
          ...library,
          catchUp: (target) => catchUp(snapshot, target),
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
