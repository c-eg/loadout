import { randomUUID } from "node:crypto";
import type {
  CoreEngine,
  InstallProgress,
  InstallSkillRequest,
  PlacementConflict,
} from "../api";
import { isPlacedIn } from "../library/library-manifest-file";
import { assertNewToLibrary } from "../library/library-status";
import type { SkillChange } from "../library/skill-change";
import { isValidSkillName } from "../skills/skill-inspector";
import { downloadSkill } from "../sources/download-skill";
import type { SourceAdapter } from "../sources/source-adapter";
import { previewDiscoveredSkills } from "../sources/source-preview";
import { findConflict, requireNewCopy } from "../targets/target-copy";
import {
  listEnabledTargets,
  requireEnabledTarget,
  type TargetSnapshot,
} from "../targets/target-snapshot";
import { requireSkill, type EngineContext } from "./engine-context";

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
    function report() {
      return onProgress?.({ kind: "downloading", skillIndex, downloadedFiles });
    }

    report();
    const skill = await downloadSkill(adapter, request.source, () => {
      downloadedFiles++;
      report();
    });
    downloads.push({ ...request, ...skill });
  }

  return downloads;
}

async function planInstall(
  downloads: DownloadedSkill[],
  snapshot: TargetSnapshot
): Promise<SkillChange[]> {
  const changes: SkillChange[] = [];

  for (const download of downloads) {
    const { source, files, name, description, contentHash } = download;
    const targets = await Promise.all(
      [...new Set(download.targetIds)].map((targetId) =>
        requireEnabledTarget(targetId, snapshot)
      )
    );
    assertNewToLibrary(snapshot.manifest, name, source);

    if (changes.some(({ skill }) => skill.name === name)) {
      throw new Error(
        `Only one Skill named ${name} can be installed at a time.`
      );
    }

    const copies: SkillChange["copies"] = [];

    for (const target of targets) {
      const agreed = download.replacing?.[target.id];
      const mode = await requireNewCopy(target, name, agreed);
      copies.push({ target, mode });
    }

    changes.push({
      skill: {
        name,
        description,
        source,
        installation: randomUUID(),
        contentHash,
        placements: [],
      },
      files,
      libraryCopy: "create",
      copies,
    });
  }

  return changes;
}

export function createInstallOperations({
  turns,
  allowance,
  fullSearches,
  describer,
}: EngineContext): Pick<
  CoreEngine,
  "previewSource" | "findPlacementConflicts" | "installSkills"
> {
  return {
    async previewSource(sourceInput) {
      const recordSearch = fullSearches.start();
      const discovery = await allowance.runSourceOperation(
        "manual",
        (adapter) => adapter.discoverSkills(sourceInput)
      );

      const preview = previewDiscoveredSkills(
        discovery,
        await turns.readManifest()
      );
      await recordSearch(discovery);

      return preview;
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
            if (managed && isPlacedIn(managed, target.id)) {
              continue;
            }

            const conflict = await findConflict(target, skillName, managed);

            if (conflict) {
              conflicts.push(conflict);
            }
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

      return turns.changeLibrary(async (turn) => {
        await turn.place(await planInstall(downloads, turn));
        await fullSearches.save(turn.manifest);

        return describer.describeSkills(
          downloads.map(({ name }) => requireSkill(turn.manifest, name)),
          await listEnabledTargets(turn)
        );
      });
    },
  };
}
