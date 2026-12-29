import { watch, type Ref } from "vue";
import type {
  CompletedUpdateCheck,
  LibraryOverview,
  LibrarySkill,
  SkippedUpdateCheck,
  UpdateCheckInterruption,
} from "../../../shared/loadout-bridge";
import {
  appliedMessage,
  outcomeMessages,
} from "../../../shared/update-messages";
import { useToasts, type Toast } from "../toasts";
import { describeInterruption } from "./check-messages";
import { currentOutcomes, matchingSkills } from "./check-outcomes";
import type { CheckWait, CheckWaiting } from "./update-check-wait";

const checkToastId = "skill-update-check";

interface ResultNotice {
  kind: "result";
  result: CompletedUpdateCheck;
  affected: LibrarySkill[];
}

type Notice =
  | { kind: "startup" }
  | { kind: "failure"; applied: number; interruption?: UpdateCheckInterruption }
  | ResultNotice;

function resultKind(unavailable: number, available: number): Toast["kind"] {
  if (unavailable) {
    return "warning";
  }

  return available ? "info" : "success";
}

export type Checked = Pick<LibraryOverview, "skills" | "upToDate">;

interface CheckNoticeOptions {
  skills(): LibrarySkill[] | undefined;
  wait: Readonly<Ref<CheckWait>>;
  checking: Readonly<Ref<boolean>>;
  canCheck(): boolean;
  checkForUpdates(): void;
  refreshWait(): void;
  setUpGitHub(): void;
  openUpdates(): void;
}

// The one notification about update checks. It stays true while the Library and
// the wait for the next check change around it.
export function useCheckNotice({
  skills: librarySkills,
  wait,
  checking,
  canCheck,
  checkForUpdates,
  refreshWait,
  setUpGitHub,
  openUpdates,
}: CheckNoticeOptions) {
  const { notify, dismiss, getToast } = useToasts();

  // Only the notification we published can be revised. Dismissing it (including
  // by following a warning action) also ends any outstanding recovery attempt.
  let notice: Notice | undefined = { kind: "startup" };
  let owner: Toast | undefined;

  function currentNotice() {
    return owner === getToast(checkToastId) ? notice : undefined;
  }

  function currentInterruption() {
    const current = currentNotice();

    if (current?.kind !== "failure" || !current.interruption) {
      return undefined;
    }

    const { applied, interruption } = current;

    return { applied, interruption };
  }

  function publish(toast: Omit<Toast, "id">, next?: Notice, revising = false) {
    // Re-reading the same outcome must not restart the timer or announce it again.
    if (
      !revising ||
      owner?.message !== toast.message ||
      owner.action?.label !== toast.action?.label ||
      owner.secondaryAction?.label !== toast.secondaryAction?.label
    ) {
      notify({ id: checkToastId, ...toast });
      owner = getToast(checkToastId);
    }

    notice = next;
  }

  function recoveryActions(
    { reason }: UpdateCheckInterruption,
    unavailable: number,
    waiting?: CheckWaiting
  ): Pick<Toast, "action" | "secondaryAction"> {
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
      secondaryAction: reason === "connection" ? inSettings : affected,
    };
  }

  function showInterruption(
    interruption: UpdateCheckInterruption,
    applied: number,
    revising = false
  ) {
    const skills = librarySkills();
    const { available, unavailable } = skills
      ? currentOutcomes(skills, interruption)
      : interruption;
    const waiting = wait.value.kind === "waiting" ? wait.value : undefined;
    publish(
      {
        kind: "error",
        message: describeInterruption(
          interruption,
          { applied: applied + interruption.applied, available, unavailable },
          waiting
        ),
        ...recoveryActions(interruption, unavailable, waiting),
      },
      { kind: "failure", interruption, applied },
      revising
    );
  }

  function showResult(
    { skills, upToDate }: Checked,
    result: CompletedUpdateCheck,
    previous?: ResultNotice
  ) {
    const { applied } = result;
    // A Library refresh can only shrink this warning. A new scheduled result
    // owns a fresh action even when its counts and message are identical.
    const refreshing = previous?.result === result;
    const { affected, available, unavailable } = currentOutcomes(
      skills,
      result,
      refreshing ? previous.affected : undefined
    );

    // Resolving the last warning or applying the last available update
    // retires the notice. A refresh cannot create a fresh success message.
    if (previous && !unavailable && (previous.affected.length || !available)) {
      dismiss(checkToastId);

      return;
    }

    const messages = outcomeMessages({ applied, available, unavailable });

    if (messages.length) {
      publish(
        {
          kind: resultKind(unavailable, available),
          message: messages.join(" "),
          action: unavailable
            ? { label: "Open Updates", run: openUpdates }
            : undefined,
        },
        unavailable || available
          ? { kind: "result", result, affected }
          : undefined,
        refreshing
      );

      return;
    }

    if (!upToDate) {
      // A Skill may have been added or replaced while this check was running.
      publish({ kind: "info", message: "Update check finished." });
    } else {
      publish({ kind: "success", message: "All Skills are up to date." });
    }
  }

  // Update actions on a new connection or expiry, without announcing each countdown tick.
  watch(
    [
      () => wait.value.kind === "waiting" && wait.value.retryAt,
      () => wait.value.kind === "waiting" && wait.value.github?.anonymous,
      () => wait.value.kind === "waiting" && wait.value.github?.reason,
    ],
    () => {
      const current = currentInterruption();

      if (current && !checking.value && wait.value.kind !== "pending") {
        showInterruption(current.interruption, current.applied, true);
      }
    }
  );

  watch(librarySkills, (skills) => {
    const current = currentNotice();

    if (current?.kind === "result") {
      if (skills) {
        showResult({ skills }, current.result, current);
      } else if (owner?.action) {
        publish({ ...owner, action: undefined }, current);
      }

      return;
    }

    const interrupted = currentInterruption();

    if (!skills || !interrupted || checking.value) {
      return;
    }

    const { interruption, applied } = interrupted;
    // Drop obsolete actions immediately. Only the engine knows how the
    // changed revisions count towards coverage across interrupted batches.
    showInterruption(interruption, applied, true);
    const { skills: snapshot } = interruption;

    if (
      skills.length !== snapshot.length ||
      matchingSkills(skills, snapshot).length !== skills.length
    ) {
      refreshWait();
    }
  });

  return {
    showInterruption,
    showResult,
    hasInterruption: () => !!currentInterruption(),

    // Something else has happened since Loadout opened.
    endStartup() {
      if (notice?.kind === "startup") {
        notice = undefined;
      }
    },
    clear() {
      notice = undefined;
      dismiss(checkToastId);
    },

    // An interruption the engine still remembers, such as from before Loadout
    // was last closed.
    recall(interruption: UpdateCheckInterruption) {
      // A deadline may have changed the action while this read was in flight.
      const previous = currentNotice();

      if (previous?.kind === "failure" && previous.interruption) {
        showInterruption(interruption, previous.applied, true);
      } else if (interruption.manual && previous?.kind === "startup") {
        showInterruption(interruption, 0);
      } else if (interruption.manual && previous?.kind === "failure") {
        showInterruption(interruption, previous.applied);
      }
    },

    showSkipped({ reason }: SkippedUpdateCheck, { skills }: Checked) {
      publish({
        kind: "info",
        // Updates only shows when that is while there are Skills to check.
        message:
          reason === "no-skills" || !skills.length
            ? "No Skills to check."
            : "No check ran. Updates shows when you can check again.",
      });
    },

    showFailure(message: string, applied: number, recover: boolean) {
      publish(
        {
          kind: "error",
          message: applied ? `${appliedMessage(applied)} ${message}` : message,
        },
        recover ? { kind: "failure", applied } : undefined
      );
    },

    // A scheduled check can settle what an earlier one left, but nobody asked
    // for it, so it has nothing new to say.
    settleScheduled(overview: Checked, result: CompletedUpdateCheck) {
      const previous = currentNotice();

      if (previous?.kind === "result" && previous.affected.length) {
        showResult(
          overview,
          { ...result, applied: previous.result.applied },
          previous
        );
      } else {
        dismiss(checkToastId);
      }
    },
    settleScheduledFailure() {
      dismiss(checkToastId, "error");
    },
  };
}
