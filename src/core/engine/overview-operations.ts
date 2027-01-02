import type { CoreEngine, LibraryOverview, Target } from "../api";
import type { LibraryManifest } from "../library/library-manifest-file";
import { describeTargets, referTo } from "../targets/target-snapshot";
import { findUnmanagedSkills } from "../targets/unmanaged-skills";
import type { EngineContext } from "./engine-context";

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

export function createOverviewOperations({
  turns,
  libraryUpdates,
  fullSearches,
  describer,
}: EngineContext): Pick<
  CoreEngine,
  "getLibraryOverview" | "listLibrarySkills"
> {
  return {
    getLibraryOverview() {
      return turns.look(async (snapshot, enabledTargets, outdated) => {
        const { manifest, settings } = snapshot;
        const [skills, targets, unmanagedScan, searched, leftovers] =
          await Promise.all([
            describer.describeSkills(manifest.listSkills(), enabledTargets),
            describeTargets(snapshot),
            scanUnmanagedSkills(enabledTargets, manifest),
            fullSearches.inLibrary(manifest),
            turns.findLeftovers(),
          ]);
        const upToDate = (await libraryUpdates).isUpToDate(
          manifest.listSkills()
        );

        return {
          skills,
          targets,
          ...unmanagedScan,
          ...(upToDate && { upToDate }),
          ...(searched.length && { fullSearches: searched }),
          ...(outdated && { outdated }),
          ...(settings.damaged && { targetSettingsDamaged: true }),
          ...(turns.warnings.length && { warnings: [...turns.warnings] }),
          ...(leftovers.length && {
            leftovers: leftovers.map(({ targetId, ...leftover }) => ({
              ...leftover,
              target: referTo(targetId),
            })),
          }),
        };
      });
    },
    listLibrarySkills() {
      return turns.look(({ manifest }, enabledTargets) =>
        describer.describeSkills(manifest.listSkills(), enabledTargets)
      );
    },
  };
}
