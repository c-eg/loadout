import { randomUUID } from "node:crypto";
import type {
  CoreEngine,
  InstallProgress,
  InstallSkillRequest,
  PlacementConflict,
  Target,
} from "../api";
import {
  isPlacedIn,
  type ManagedSkill,
} from "../library/library-manifest-file";
import { assertNewToLibrary } from "../library/library-status";
import type { PlannedCopy } from "../library/place-copies";
import { isValidSkillName } from "../skills/skill-inspector";
import { downloadSkill } from "../sources/download-skill";
import type { SourceAdapter } from "../sources/source-adapter";
import { previewDiscoveredSkills } from "../sources/source-preview";
import { changedSinceAgreed, findConflict } from "../targets/placement-check";
import {
  listEnabledTargets,
  requireEnabledTarget,
  type TargetSnapshot,
} from "../targets/target-snapshot";
import type { EngineContext } from "./engine-context";
import { planPlacement } from "./skill-placement";

type DownloadedSkill = InstallSkillRequest &
  Awaited<ReturnType<typeof downloadSkill>>;

async function downloadAll(
  adapter: SourceAdapter,
  requests: InstallSkillRequest[],
  onProgress?: (progress: InstallProgress) => void
): Promise<DownloadedSkill[]> {
  const downloads: DownloadedSkill[] = [];
  let downloadedFiles = 0;
  for (const [skillIndex, request] of requests.entries()) {
    const report = () =>
      onProgress?.({ kind: "downloading", skillIndex, downloadedFiles });
    report();
    const skill = await downloadSkill(adapter, request.source, () => {
      downloadedFiles++;
      report();
    });
    downloads.push({ ...request, ...skill });
  }
  return downloads;
}

// Refuses to touch a folder unless it is just as the user agreed to replace it.
async function planNewCopy(
  { name, files, replacing = {} }: DownloadedSkill,
  target: Target
): Promise<PlannedCopy> {
  const agreedVersion = replacing[target.id];
  const { conflict, mode } = await planPlacement(target, name, agreedVersion);
  if (conflict?.kind === "blocked") throw new Error(conflict.explanation);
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
  return {
    targetId: target.id,
    parentFolder: target.skillsFolder,
    skillName: name,
    files,
    mode,
  };
}

async function planInstall(
  downloads: DownloadedSkill[],
  libraryFolder: string,
  snapshot: TargetSnapshot
): Promise<{ copies: PlannedCopy[]; skills: ManagedSkill[] }> {
  const copies: PlannedCopy[] = [];
  const skills: ManagedSkill[] = [];
  for (const download of downloads) {
    const { source, files, name, description, contentHash } = download;
    const targets = await Promise.all(
      [...new Set(download.targetIds)].map((targetId) =>
        requireEnabledTarget(targetId, snapshot)
      )
    );
    assertNewToLibrary(snapshot.manifest, name, source);
    if (skills.some((skill) => skill.name === name)) {
      throw new Error(
        `Only one Skill named ${name} can be installed at a time.`
      );
    }
    copies.push({
      parentFolder: libraryFolder,
      skillName: name,
      files,
      mode: "create",
    });
    for (const target of targets)
      copies.push(await planNewCopy(download, target));
    skills.push({
      name,
      description,
      source,
      installation: randomUUID(),
      contentHash,
      placements: targets.map(({ id }) => ({ targetId: id, contentHash })),
    });
  }
  return { copies, skills };
}

// Finding Skills in a Source and adding them to the Library.
export function createInstallOperations({
  turns,
  allowance,
  describer,
}: EngineContext): Pick<
  CoreEngine,
  "previewSource" | "findPlacementConflicts" | "installSkills"
> {
  return {
    async previewSource(sourceInput) {
      const discovery = await allowance.runSourceOperation(
        "manual",
        (adapter) => adapter.discoverSkills(sourceInput)
      );
      return previewDiscoveredSkills(discovery, await turns.readManifest());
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

    async installSkills(requests, onProgress) {
      // Downloads can take minutes. Let Target choices and other Library
      // changes finish while waiting, then plan against the latest state.
      const downloads = await allowance.runSourceOperation(
        "manual",
        (adapter) => downloadAll(adapter, requests, onProgress)
      );
      onProgress?.({ kind: "placing" });
      return turns.changeLibrary(async (snapshot, library) => {
        const { copies, skills } = await planInstall(
          downloads,
          turns.libraryFolder,
          snapshot
        );
        await library.place(copies, skills);
        return describer.describeSkills(
          skills,
          await listEnabledTargets(snapshot)
        );
      });
    },
  };
}
