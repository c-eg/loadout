import type { Target, TurnedOnSkills } from "../../../../shared/loadout-bridge";
import { useLoadoutBridge } from "../../loadout-bridge";
import { useToasts, type Toast } from "../../toasts";
import { describeTurnedOnSkills } from "../turned-on-skills";
import { describeChangedSince, describeTurnedOff } from "./change-messages";
import { turnedOnToast, type OwnVersion } from "./follow-ups";
import type { LibraryParts } from "./library-parts";

// Changes to many Skills in one AI tool.
export function useBulkChanges({
  questions,
  followUps,
  runChange,
  announceChange,
}: LibraryParts) {
  const bridge = useLoadoutBridge();
  const { notify } = useToasts();

  function undoTurningOn(target: Target) {
    const skillNames = followUps.undoableIn(target);
    void runChange(
      async () => {
        const { keptModifiedCopies: kept } = await bridge.turnOffSkills({
          targetId: target.id,
          skillNames,
        });
        followUps.leaveAlone(target, []);
        followUps.askWhichSkills(target);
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
    canUndo: boolean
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
              // It goes once that works, so the user can try again until then.
              dismissOnRun: false,
              disabled: () => !questions.idle(),
              run: () => undoTurningOn(target),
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
        const own = asking.length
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
        outcome.leftAlone.push(...own);
        const undecided = outcome.leftAlone.filter(
          (conflict): conflict is OwnVersion =>
            conflict.kind === "unmanaged-skill"
        );
        followUps.leaveAlone(target, undecided);
        // A replaced version is gone for good.
        const undoable = replacing ? [] : outcome.turnedOn;
        if (replacing && undecided.length)
          notify({
            id: `changed-since:${target.id}`,
            kind: "info",
            message: describeChangedSince(target, undecided),
          });
        answered = true;
        return {
          settled: [{ target, undoable }],
          report: reportTurnedOn(target, outcome, undoable.length > 0),
        };
      },
      (message) =>
        `Loadout couldn't turn on Skills in ${target.name}: ${message}`
    );
    // Even if every one was left alone, the list is where that is settled.
    if (answered) followUps.pickByHand(target);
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
