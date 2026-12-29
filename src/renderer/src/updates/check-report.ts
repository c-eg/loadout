import { watchEffect, type Ref } from "vue";
import { messageOf } from "../../../shared/error-message";
import type {
  BackgroundCheck,
  CheckOutcome,
  CompletedUpdateCheck,
  UpdateCheckFailure,
  UpdateCheckInterruption,
} from "../../../shared/loadout-bridge";
import type { Checked, CheckNotice } from "./check-notice";

export type FinishedCheck =
  | {
      kind: "finished";
      manual: "tray" | "library";
      manualApplied: number;
      result: CheckOutcome;
    }
  | {
      kind: "finished";
      manual: false;
      result: CompletedUpdateCheck | BackgroundCheck | UpdateCheckFailure;
    };

export type UpdateCheck =
  | { kind: "idle" }
  | { kind: "checking"; showProgress: boolean }
  // Waiting for the user to finish what they are doing before it says so.
  | FinishedCheck;

export interface ReportLibrary {
  idle: () => boolean;
  // Shows what it read, unless something newer is there by then.
  readOverview: () => Promise<Checked & { apply(): boolean }>;
  scheduledError: (message?: string) => void;
}

/** Tells the user how each finished check went. */
export function useCheckReport({
  updateCheck,
  library,
  notice,
  latestInterruption,
}: {
  updateCheck: Ref<UpdateCheck>;
  library: ReportLibrary;
  notice: CheckNotice;
  latestInterruption: () => Promise<UpdateCheckInterruption | undefined>;
}) {
  function report(
    { result, ...check }: FinishedCheck,
    overview: Checked,
    interruption?: UpdateCheckInterruption
  ) {
    const applied = check.manual ? check.manualApplied : 0;

    if (result.kind !== "skipped") {
      library.scheduledError();
    }

    switch (result.kind) {
      case "background":
        return;
      case "skipped":
        if (check.manual === "tray") {
          notice.showSkipped(result, overview);
        }

        return;
      case "completed":
        if (check.manual) {
          notice.showResult(overview, { ...result, applied });
        } else {
          notice.settleScheduled(overview, result);
        }

        return;
      case "error":
        if (interruption) {
          notice.showInterruption(interruption, applied);
        } else if (check.manual) {
          notice.showFailure(result.message, applied, true);
        } else {
          notice.settleScheduledFailure();
          library.scheduledError(result.message);
        }
    }
  }

  async function readAndReport(check: FinishedCheck, isStale: () => boolean) {
    const { result } = check;

    try {
      const [overview, interruption] = await Promise.all([
        library.readOverview(),
        result.kind === "error"
          ? (result.state?.interruption ?? latestInterruption())
          : undefined,
      ]);

      if (isStale() || !overview.apply()) {
        return;
      }

      report(check, overview, interruption);
    } catch (error) {
      if (isStale()) {
        return;
      }

      const message = `Loadout couldn't refresh your Library: ${messageOf(error)}`;

      if (check.manual) {
        notice.showFailure(
          message,
          check.manualApplied,
          result.kind === "error"
        );
      } else {
        library.scheduledError(message);
      }
    }

    updateCheck.value = { kind: "idle" };
  }

  // Never interrupt a local change or a confirmation dialog when a check finishes.
  watchEffect((onCleanup) => {
    const check = updateCheck.value;

    if (check.kind !== "finished" || !library.idle()) {
      return;
    }

    // A local change or a newer result invalidates this read. Resume when idle.
    let stale = false;
    onCleanup(() => {
      stale = true;
    });
    void readAndReport(check, () => stale);
  });
}
