import { shallowRef } from "vue";
import type {
  LibraryOverview,
  PlacementConflict,
  Target,
  UnmanagedSkill,
} from "../../../../shared/loadout-bridge";
import { mayHaveOwnVersion, ownVersionIn } from "../skill-places";
import type { LibraryState } from "./library-state";

export type OwnVersion = Extract<
  PlacementConflict,
  { kind: "unmanaged-skill" }
>;

// Skills left alone because the AI tool already has its own version, which the
// user still has to decide about.
export function createOwnVersions({ unmanagedSkills }: LibraryState) {
  const leftAlone = shallowRef<Partial<Record<Target["id"], OwnVersion[]>>>({});

  function leaveAlone({ id }: Pick<Target, "id">, versions: OwnVersion[]) {
    leftAlone.value = { ...leftAlone.value, [id]: versions };
  }

  function ownVersionsIn({ id }: Pick<Target, "id">) {
    return leftAlone.value[id] ?? [];
  }

  return {
    leaveAlone,
    ownVersionsIn,
    hasOwnVersion(skillName: string, target: Pick<Target, "id">) {
      return !!ownVersionIn(unmanagedSkills.value, skillName, target);
    },
    // Whatever turns up under that name later is another one.
    forgetDeleted({ name, placementName = name, target }: UnmanagedSkill) {
      leaveAlone(
        target,
        ownVersionsIn(target).filter(
          ({ skillName }) => skillName !== placementName
        )
      );
    },
    // What has been settled doesn't come back later.
    dropSettled(overview: LibraryOverview) {
      leftAlone.value = Object.fromEntries(
        Object.entries(leftAlone.value).map(([id, versions]) => [
          id,
          versions.filter(({ skillName, target }) =>
            mayHaveOwnVersion(overview, skillName, target)
          ),
        ])
      );
    },
  };
}

export type OwnVersions = ReturnType<typeof createOwnVersions>;
