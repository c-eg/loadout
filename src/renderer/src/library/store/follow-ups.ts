import { shallowRef } from "vue";
import type {
  LibraryOverview,
  PlacementConflict,
  Target,
  TargetReference,
} from "../../../../shared/loadout-bridge";
import { useToasts } from "../../toasts";
import { mayHaveOwnVersion, ownVersionIn } from "../skill-targets";
import type { LibraryState } from "./library-state";

export type OwnVersion = Extract<
  PlacementConflict,
  { kind: "unmanaged-skill" }
>;

// What the user has decided about by making a change: some of the Skills in an
// AI tool, or all of them. In the second case, Undo from then on only takes back
// what this change turned on, if anything.
export type Settled = { target: TargetReference } & (
  { skillNames: string[]; undoable?: undefined } | { undoable: string[] }
);

interface FollowUps {
  // What Undo would still turn off.
  undoable: string[];
  // Skills left alone because the AI tool already has its own version, which the
  // user still has to decide about.
  ownVersions: OwnVersion[];
  // The AI tool's page lists the Skills even while none is on, because the user
  // is picking them. Otherwise it asks which Skills the AI tool should get.
  pickedByHand: boolean;
}

type HasTargetId = Pick<Target, "id">;

const nothing: FollowUps = {
  undoable: [],
  ownVersions: [],
  pickedByHand: false,
};

/** The latest activation notice for this AI tool can include an Undo action. */
export function turnedOnToast({ id }: HasTargetId) {
  return `turned-on:${id}`;
}

/** Tracks pending choices and undoable changes separately for each AI tool. */
export function useFollowUps({ unmanagedSkills }: LibraryState) {
  const { dismiss } = useToasts();
  const byTarget = shallowRef<Partial<Record<Target["id"], FollowUps>>>({});

  function followUpsIn({ id }: HasTargetId) {
    return byTarget.value[id] ?? nothing;
  }

  function update(target: HasTargetId, change: Partial<FollowUps>) {
    byTarget.value = {
      ...byTarget.value,
      [target.id]: { ...followUpsIn(target), ...change },
    };
  }

  function ownVersionsBesides(target: HasTargetId, skillNames: string[]) {
    return followUpsIn(target).ownVersions.filter(
      ({ skillName }) => !skillNames.includes(skillName)
    );
  }

  function settleSkills(target: HasTargetId, skillNames: string[]) {
    update(target, {
      undoable: followUpsIn(target).undoable.filter(
        (name) => !skillNames.includes(name)
      ),
      // Whatever turns up under that name later is another one.
      ownVersions: ownVersionsBesides(target, skillNames),
    });
  }

  return {
    settle(settled: Settled[]) {
      for (const change of settled) {
        const { target } = change;
        const couldUndo = followUpsIn(target).undoable.length > 0;

        if (change.undoable) {
          update(target, { undoable: change.undoable });
        } else {
          settleSkills(target, change.skillNames);
        }

        const canUndo = followUpsIn(target).undoable.length > 0;

        if (change.undoable || (couldUndo && !canUndo)) {
          dismiss(turnedOnToast(target));
        }
      }
    },
    undoableIn: (target: HasTargetId) => followUpsIn(target).undoable,

    leaveAlone(target: HasTargetId, ownVersions: OwnVersion[]) {
      update(target, { ownVersions });
    },
    ownVersionsIn: (target: HasTargetId) => followUpsIn(target).ownVersions,
    ownVersionsBesides,
    hasOwnVersion(skillName: string, target: HasTargetId) {
      return !!ownVersionIn(unmanagedSkills.value, skillName, target);
    },
    // What has been settled doesn't come back later.
    dropSettled(overview: LibraryOverview) {
      for (const [id, { ownVersions }] of Object.entries(byTarget.value)) {
        update(
          { id: id as Target["id"] },
          {
            ownVersions: ownVersions.filter(({ skillName, target }) =>
              mayHaveOwnVersion(overview, skillName, target)
            ),
          }
        );
      }
    },

    isPickedByHand: (target: HasTargetId) => followUpsIn(target).pickedByHand,
    pickByHand(target: HasTargetId) {
      update(target, { pickedByHand: true });
    },
    askWhichSkills(target: HasTargetId) {
      update(target, { pickedByHand: false });
    },
  };
}

export type ToolFollowUps = ReturnType<typeof useFollowUps>;
