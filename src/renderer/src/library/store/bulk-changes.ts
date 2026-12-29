import type { Target, TurnedOnSkills } from "../../../../shared/loadout-bridge";
import { useLoadoutBridge } from "../../loadout-bridge";
import { useToasts, type Toast } from "../../toasts";
import { describeTurnedOnSkills } from "../turned-on-skills";
import {
  describeChangedSince,
  describeLeftAlone,
  describeTurnedOff,
} from "./change-messages";
import { turnedOnToast, type OwnVersion } from "./follow-ups";
import type { LibraryParts } from "./library-parts";

export function useBulkChanges({
  questions,
  followUps,
  runChange,
  announceChange,
}: LibraryParts) {
  const bridge = useLoadoutBridge();
  const { notify } = useToasts();

  // Also takes back what that change asked about. Earlier questions stay.
  function undoTurningOn(target: Target, asked: string[]) {
    const skillNames = followUps.undoableIn(target);
    void runChange(
      async () => {
        const { keptModifiedCopies: kept } = await bridge.turnOffSkills({
          targetId: target.id,
          skillNames,
        });
        const earlier = followUps.ownVersionsBesides(target, asked);
        followUps.leaveAlone(target, earlier);

        // The list asks about the Skills left from earlier changes, so keep it
        // while there are any.
        if (!earlier.length) {
          followUps.askWhichSkills(target);
        }

        announceChange(describeTurnedOff(target, skillNames, kept));

        return { settled: [{ target, undoable: [] }] };
      },
      (message) =>
        `Loadout couldn't turn off Skills in ${target.name}: ${message}`
    );
  }

  function reportTurnedOn(
    target: Target,
    outcome: TurnedOnSkills,
    canUndo: boolean,
    asked: string[]
  ): Toast | undefined {
    const report = describeTurnedOnSkills(outcome, target);

    return (
      report && {
        id: turnedOnToast(target),
        ...report,
        action: canUndo
          ? {
              label: "Undo",
              name: `Undo turning on Skills in ${target.name}`,
              // The notification goes once undoing works, so the user can try
              // again until then.
              dismissOnRun: false,
              disabled: () => !questions.idle(),
              run: () => undoTurningOn(target, asked),
            }
          : undefined,
      }
    );
  }

  async function turnOnSkills(
    target: Target,
    skillNames: string[],
    {
      replacing,
      asking = [],
    }: {
      replacing?: OwnVersion[];
      // Skills the user wants there that need an answer each, because the AI
      // tool has its own. They stay off until then.
      asking?: string[];
    } = {}
  ) {
    let answered = false;
    await runChange(
      async () => {
        const conflicts = asking.length
          ? await bridge.findPlacementConflicts(asking, [target.id])
          : [];
        const outcome: TurnedOnSkills = skillNames.length
          ? await bridge.turnOnSkills({
              targetId: target.id,
              skillNames,
              replacing: replacing?.map(({ skillName, version }) => ({
                skillName,
                version,
              })),
            })
          : { turnedOn: [], leftAlone: [] };
        outcome.leftAlone.push(...conflicts);
        const undecided = outcome.leftAlone.filter(
          (conflict): conflict is OwnVersion =>
            conflict.kind === "unmanaged-skill"
        );
        const before = followUps
          .ownVersionsIn(target)
          .map(({ skillName }) => skillName);
        const asked = undecided
          .map(({ skillName }) => skillName)
          .filter((name) => !before.includes(name));
        // Replacing some answers every question. Turning on more leaves the
        // earlier ones open.
        const earlier = replacing
          ? []
          : followUps.ownVersionsBesides(target, [...skillNames, ...asking]);
        followUps.leaveAlone(target, [...earlier, ...undecided]);
        // A replaced version is gone for good.
        const undoable = replacing ? [] : outcome.turnedOn;

        if (replacing && undecided.length) {
          notify({
            id: `changed-since:${target.id}`,
            kind: "info",
            message: describeChangedSince(target, undecided),
          });
        } else if (undecided.length) {
          announceChange(describeLeftAlone(target, undecided.length));
        }

        answered = true;

        return {
          settled: [{ target, undoable }],
          report: reportTurnedOn(target, outcome, undoable.length > 0, asked),
        };
      },
      (message) =>
        `Loadout couldn't turn on Skills in ${target.name}: ${message}`
    );

    // Even if every one was left alone, the list is where that is settled.
    if (answered) {
      followUps.pickByHand(target);
    }
  }

  function turnOffSkills(target: Target, skillNames: string[]) {
    void runChange(
      async () => {
        const { keptModifiedCopies: kept } = await bridge.turnOffSkills({
          targetId: target.id,
          skillNames,
        });
        notify({
          id: `turned-off:${target.id}`,
          kind: kept.length ? "info" : "success",
          message: describeTurnedOff(target, skillNames, kept),
        });

        return { settled: [{ target, undoable: [] }] };
      },
      (message) =>
        `Loadout couldn't turn off Skills in ${target.name}: ${message}`
    );
  }

  return { turnOnSkills, turnOffSkills };
}

export type BulkChanges = ReturnType<typeof useBulkChanges>;
