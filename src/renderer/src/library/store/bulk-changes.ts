import { shallowRef } from "vue";
import type { Target, TurnedOnSkills } from "../../../../shared/loadout-bridge";
import { useLoadoutBridge } from "../../loadout-bridge";
import { useToasts } from "../../toasts";
import { describeTurnedOnSkills } from "../turned-on-skills";
import { describeChangedSince, describeTurnedOff } from "./change-messages";
import type { LibraryParts } from "./library-parts";
import type { OwnVersion } from "./own-versions";
import { undoToast } from "./turn-on-undo";

// Changes to many Skills in one AI tool.
export function useBulkChanges({
  questions,
  ownVersions,
  undo,
  runChange,
  announceChange,
}: LibraryParts) {
  const bridge = useLoadoutBridge();
  const { notify } = useToasts();

  // AI tools whose page lists the Skills even while none is on, because the user
  // is picking them. The rest ask which ones they should get.
  const pickedByHand = shallowRef<ReadonlySet<Target["id"]>>(new Set());
  function pickByHand(targetId: Target["id"]) {
    pickedByHand.value = new Set([...pickedByHand.value, targetId]);
  }
  function askWhichSkills(targetId: Target["id"]) {
    pickedByHand.value = new Set(
      [...pickedByHand.value].filter((id) => id !== targetId)
    );
  }

  function undoTurningOn(target: Target) {
    const skillNames = undo.take(target.id);
    ownVersions.leaveAlone(target, []);
    void runChange(
      async () => {
        const { keptModifiedCopies: kept } = await bridge.turnOffSkills({
          targetId: target.id,
          skillNames,
        });
        askWhichSkills(target.id);
        announceChange(describeTurnedOff(target, skillNames, kept));
      },
      (message) =>
        `Loadout couldn't turn off Skills in ${target.name}: ${message}`
    );
  }

  function reportTurnedOn(
    target: Target,
    outcome: TurnedOnSkills,
    canUndo: boolean
  ) {
    if (canUndo) undo.remember(target.id, outcome.turnedOn);
    const report = describeTurnedOnSkills(outcome, target);
    if (!report) return;
    notify({
      id: undoToast(target.id),
      ...report,
      action:
        canUndo && outcome.turnedOn.length
          ? {
              label: "Undo",
              name: `Undo turning on Skills in ${target.name}`,
              disabled: () => !questions.idle(),
              run: () => undoTurningOn(target),
            }
          : undefined,
    });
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
        // A newer change to the AI tool leaves an earlier Undo nothing to go
        // back to.
        undo.forget(target.id);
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
        ownVersions.leaveAlone(target, undecided);
        // A replaced version is gone for good.
        reportTurnedOn(target, outcome, !replacing);
        if (replacing && undecided.length)
          notify({
            id: `changed-since:${target.id}`,
            kind: "info",
            message: describeChangedSince(target, undecided),
          });
        answered = true;
      },
      (message) =>
        `Loadout couldn't turn on Skills in ${target.name}: ${message}`
    );
    // Even if every one was left alone, the list is where that is settled.
    if (answered) pickByHand(target.id);
  }

  function turnOffSkills(target: Target, skillNames: string[]) {
    void runChange(
      async () => {
        undo.forget(target.id);
        const { keptModifiedCopies: kept } = await bridge.turnOffSkills({
          targetId: target.id,
          skillNames,
        });
        notify({
          id: `turned-off:${target.id}`,
          kind: kept.length ? "info" : "success",
          message: describeTurnedOff(target, skillNames, kept),
        });
      },
      (message) =>
        `Loadout couldn't turn off Skills in ${target.name}: ${message}`
    );
  }

  return { pickedByHand, pickByHand, turnOnSkills, turnOffSkills };
}
