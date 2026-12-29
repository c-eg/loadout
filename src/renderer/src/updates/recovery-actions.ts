import type { UpdateCheckInterruption } from "../../../shared/loadout-bridge";
import type { Toast } from "../toasts";
import type { CheckWaiting } from "./update-check-wait";

export interface RecoveryOptions {
  canCheck(): boolean;
  checkForUpdates(): void;
  setUpGitHub(): void;
  openUpdates(): void;
}

/** What the user can do about a check that didn't finish. */
export function recoveryActions({
  canCheck,
  checkForUpdates,
  setUpGitHub,
  openUpdates,
  interruption,
  unavailable,
  waiting,
}: RecoveryOptions & {
  interruption: UpdateCheckInterruption;
  unavailable: number;
  waiting?: CheckWaiting;
}): Pick<Toast, "action" | "secondaryAction"> {
  const inSettings = {
    label: "Set up in Settings",
    dismissOnRun: false,
    run: setUpGitHub,
  };
  const affected = unavailable
    ? {
        label: "Open Updates",
        dismissOnRun: false,
        run: openUpdates,
      }
    : undefined;

  // Waiting is all that would help without an account.
  if (waiting?.github?.anonymous) {
    return { action: inSettings, secondaryAction: affected };
  }

  return {
    action: {
      label: "Try again",
      dismissOnRun: false,
      disabled: () => !canCheck(),
      run: checkForUpdates,
    },
    secondaryAction:
      interruption.reason === "connection" ? inSettings : affected,
  };
}
