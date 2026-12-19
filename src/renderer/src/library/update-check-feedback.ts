import {
  coverage,
  appliedMessage,
  outcomeMessages,
} from "../../../shared/update-messages";
import {
  computed,
  onMounted,
  onUnmounted,
  shallowRef,
  watch,
  watchEffect,
} from "vue";
import { messageOf } from "../../../shared/error-message";
import { sameRevision } from "../../../shared/source-location";
import type {
  CompletedUpdateCheck,
  BackgroundCheck,
  LibrarySkill,
  UpdateCheckInterruption,
  UpdateCheckResult,
} from "../../../shared/loadout-bridge";
import { useLoadoutBridge } from "../loadout-bridge";
import { useAnnouncement } from "../announcements";
import { useToasts, type Toast } from "../toasts";
import { hasAvailableUpdate } from "./skill-status";
import { useUpdateCheckWait } from "./update-check-wait";

const checkToastId = "skill-update-check";
export const reserveMessage =
  "Loadout paused this check to reserve five GitHub requests for other operations.";

interface CheckFailure {
  kind: "error";
  message: string;
  interruption: Promise<UpdateCheckInterruption | undefined>;
}

type UpdateCheck =
  | { kind: "idle" }
  | { kind: "checking"; showProgress: boolean }
  | {
      kind: "finished";
      manual: "tray" | "library";
      manualApplied: number;
      result: UpdateCheckResult | CheckFailure;
    }
  | {
      kind: "finished";
      manual: false;
      result: CompletedUpdateCheck | BackgroundCheck | CheckFailure;
    };

function sourceUnavailable(skill: LibrarySkill) {
  return skill.update?.kind === "unavailable";
}

function matchingSkills(
  skills: LibrarySkill[],
  snapshot: CompletedUpdateCheck["skills"]
) {
  // A user can remove, replace or update a Skill before closing a dialog.
  // Keep automatic changes, but only advertise updates and failures that remain.
  const sources = new Map(snapshot.map(({ name, source }) => [name, source]));
  return skills.filter(({ name, source }) => {
    const previous = sources.get(name);
    return previous && sameRevision(previous, source);
  });
}

function remainingFailures(
  skills: LibrarySkill[],
  failed: CompletedUpdateCheck["skills"]
) {
  return matchingSkills(skills, failed).filter(sourceUnavailable);
}

function failedSkills(result: CompletedUpdateCheck | UpdateCheckInterruption) {
  return result.skills.filter((skill) => skill.unavailableReason !== undefined);
}

function currentOutcomes(
  skills: LibrarySkill[],
  result: CompletedUpdateCheck | UpdateCheckInterruption,
  failed = failedSkills(result)
) {
  const current = matchingSkills(skills, result.skills);
  const affected = remainingFailures(current, failed);
  return {
    current,
    affected,
    available: Math.min(
      result.available,
      current.filter(hasAvailableUpdate).length
    ),
    unavailable: affected.length,
  };
}

interface ResultNotice {
  kind: "result";
  result: CompletedUpdateCheck;
  affected: LibrarySkill[];
}

type Notice =
  | { kind: "startup" }
  | { kind: "failure"; applied: number; interruption?: UpdateCheckInterruption }
  | ResultNotice;

interface Library<Overview> {
  skills: () => LibrarySkill[] | undefined;
  idle: () => boolean;
  readOverview: () => Promise<Overview>;
  applyOverview: (overview: Overview) => void;
  scheduledError: (message?: string) => void;
  inspectionChanged: (affected?: LibrarySkill[]) => void;
  signIn: () => void;
}

export function useUpdateCheckFeedback<
  Overview extends { skills: LibrarySkill[] },
>(library: Library<Overview>) {
  const bridge = useLoadoutBridge();
  const { notify, dismiss, getToast } = useToasts();
  const {
    wait,
    refreshWait: readWait,
    afterCheck,
    tick,
  } = useUpdateCheckWait();
  const updateCheck = shallowRef<UpdateCheck>({ kind: "idle" });
  const checking = computed(() => updateCheck.value.kind !== "idle");
  const checkUnavailable = computed(
    () => checking.value || wait.value.kind !== "ready"
  );
  const showProgress = computed(
    () =>
      updateCheck.value.kind === "checking" && updateCheck.value.showProgress
  );
  useAnnouncement(() =>
    showProgress.value ? "Checking for updates…" : undefined
  );
  let progressTimer: number | undefined;
  onUnmounted(() => window.clearTimeout(progressTimer));

  const refreshingCheck = computed(() => updateCheck.value.kind === "finished");
  const inspection = shallowRef<LibrarySkill[]>();

  function inspect(failed: CompletedUpdateCheck["skills"]) {
    const skills = library.skills();
    if (!skills || !library.idle()) return;
    const affected = remainingFailures(skills, failed);
    if (!affected.length) return;
    inspection.value = affected;
    library.inspectionChanged(affected);
    return true;
  }

  function showAllSkills() {
    if (!inspection.value) return;
    inspection.value = undefined;
    library.inspectionChanged();
  }

  // Only the notification we published can be revised. Dismissing it (including
  // by following a warning action) also ends any outstanding recovery attempt.
  let notice: Notice | undefined = { kind: "startup" };
  let owner: Toast | undefined;
  function currentNotice() {
    return owner === getToast(checkToastId) ? notice : undefined;
  }

  const announceWait = useAnnouncement();
  watch(wait, (next, previous) => {
    if (
      next.kind === "waiting" &&
      previous.kind === "waiting" &&
      previous.retryAt === next.retryAt &&
      previous.origin === next.origin
    )
      return;

    // Failure toasts include the deadline and, if retained, the retry action.
    if (next.kind === "waiting" && next.origin === "manual")
      return announceWait(next.announcement);
    if (
      next.kind === "ready" &&
      previous.kind === "waiting" &&
      previous.origin !== "silent"
    ) {
      const current = currentNotice();
      const check = updateCheck.value;
      if (
        library.skills()?.length &&
        !(current?.kind === "failure" && current.interruption) &&
        !(check.kind === "finished" && check.result.kind === "error")
      )
        return announceWait("Check for Updates is available again.");
    }
    announceWait();
  });

  function inspectInterruption() {
    const current = currentNotice();
    if (current?.kind === "failure" && current.interruption)
      inspect(failedSkills(current.interruption));
  }

  function publish(toast: Omit<Toast, "id">, next?: Notice, revising = false) {
    // Re-reading the same outcome must not restart the timer or announce it again.
    if (
      !revising ||
      owner?.message !== toast.message ||
      owner.action?.label !== toast.action?.label
    ) {
      notify({ id: checkToastId, ...toast });
      owner = getToast(checkToastId);
    }
    notice = next;
  }

  async function refreshWait() {
    const check = updateCheck.value;
    const interruption = await readWait();
    if (!interruption || check !== updateCheck.value || checking.value) return;
    // A deadline may have changed the action while this read was in flight.
    const previous = currentNotice();
    if (previous?.kind === "failure" && previous.interruption) {
      showInterruption(interruption, previous.applied, true);
    } else if (
      interruption.manual &&
      (previous?.kind === "startup" || previous?.kind === "failure")
    ) {
      showInterruption(
        interruption,
        previous.kind === "startup" ? 0 : previous.applied
      );
    }
  }
  onMounted(refreshWait);

  // Update actions on sign-in or expiry, without announcing each countdown tick.
  watch(
    [
      () => wait.value.kind === "waiting" && wait.value.retryAt,
      () => wait.value.kind === "waiting" && wait.value.github?.anonymous,
      () => wait.value.kind === "waiting" && wait.value.github?.reason,
    ],
    () => {
      const current = currentNotice();
      if (
        current?.kind === "failure" &&
        current.interruption &&
        !checking.value &&
        wait.value.kind !== "pending"
      )
        showInterruption(current.interruption, current.applied, true);
    }
  );

  async function checkForUpdates() {
    if (checkUnavailable.value || !library.idle() || !library.skills()?.length)
      return;
    if (notice?.kind === "startup") notice = undefined;
    updateCheck.value = { kind: "checking", showProgress: false };
    progressTimer = window.setTimeout(() => {
      updateCheck.value = { kind: "checking", showProgress: true };
    }, 200);
    try {
      const result = await bridge.checkForUpdates();
      if (result.kind === "background") {
        finishBackground();
        return;
      }
      updateCheck.value = {
        kind: "finished",
        manual: "library",
        manualApplied: result.kind === "completed" ? result.applied : 0,
        result,
      };
      afterCheck("manual");
    } catch (error) {
      updateCheck.value = {
        kind: "finished",
        manual: "library",
        manualApplied: 0,
        result: {
          kind: "error",
          interruption: afterCheck("failure"),
          message: `Loadout couldn't check for updates: ${messageOf(error)}`,
        },
      };
    } finally {
      window.clearTimeout(progressTimer);
    }
  }

  function finishBackground() {
    notice = undefined;
    dismiss(checkToastId);
    afterCheck("silent");
    updateCheck.value = {
      kind: "finished",
      manual: false,
      result: { kind: "background" },
    };
  }

  const unsubscribe = bridge.onScheduledCheck((event) => {
    // The latest check can resolve earlier failures or pending updates, but
    // cannot undo changes already made by the manual check behind a dialog.
    if (notice?.kind === "startup") notice = undefined;
    const pending = updateCheck.value;
    if (pending.kind === "checking") return;
    if (event.kind === "background") return finishBackground();
    if (event.kind === "manual") {
      const { result } = event;
      const interruption = afterCheck(
        result.kind === "error" ? "failure" : "manual"
      );
      updateCheck.value = {
        kind: "finished",
        manual: "tray",
        manualApplied: result.kind === "completed" ? result.applied : 0,
        result:
          result.kind === "error"
            ? {
                kind: "error",
                interruption,
                message: `Loadout couldn't check for updates: ${result.message}`,
              }
            : result,
      };
      return;
    }
    const interruption = afterCheck("silent");
    const result: CompletedUpdateCheck | CheckFailure =
      event.kind === "error"
        ? {
            kind: "error",
            interruption,
            message: `Automatic update check failed: ${event.message}`,
          }
        : event;
    updateCheck.value =
      pending.kind === "finished" &&
      pending.manual &&
      pending.result.kind !== "skipped"
        ? { ...pending, result }
        : { kind: "finished", manual: false, result };
  });
  onUnmounted(unsubscribe);

  function showInterruption(
    interruption: UpdateCheckInterruption,
    applied: number,
    revising = false
  ) {
    const skills = library.skills();
    const { available, unavailable } = skills
      ? currentOutcomes(skills, interruption)
      : interruption;
    const { checked, total, reason, retryAt } = interruption;
    const waiting = wait.value.kind === "waiting" ? wait.value : undefined;
    const github =
      (reason !== "network" && reason !== "failed") || waiting?.github;
    const explanation =
      reason === "failed"
        ? "Loadout couldn't finish checking for updates."
        : reason === "oversized"
          ? `This Library needs more than one GitHub allowance window. ${reserveMessage}`
          : reason === "reserve"
            ? reserveMessage
            : github
              ? "GitHub's rate limit interrupted this check."
              : "GitHub couldn't be reached. Check your internet connection.";
    const time = new Date(waiting?.retryAt ?? retryAt).toLocaleTimeString();
    const recovery = !waiting
      ? "You can retry now."
      : `You can retry at ${time}.`;
    const message = [
      explanation,
      coverage(checked, total),
      ...outcomeMessages({
        applied: applied + interruption.applied,
        available,
        unavailable,
      }),
      recovery,
    ].join(" ");
    publish(
      {
        kind: "error",
        message,
        secondaryAction: unavailable
          ? {
              label: "View affected Skills",
              dismissOnRun: false,
              disabled: () => !library.idle(),
              run: inspectInterruption,
            }
          : undefined,
        action: waiting?.github?.anonymous
          ? {
              label: "Sign in with GitHub",
              dismissOnRun: false,
              run: library.signIn,
            }
          : {
              label: "Retry",
              dismissOnRun: false,
              disabled: () =>
                checkUnavailable.value ||
                !library.idle() ||
                !library.skills()?.length,
              run: checkForUpdates,
            },
      },
      { kind: "failure", interruption, applied },
      revising
    );
  }

  function showCheckResult(
    skills: LibrarySkill[],
    result: CompletedUpdateCheck,
    previous?: ResultNotice
  ) {
    const { checked, applied } = result;
    // A Library refresh can only shrink this warning. A new scheduled result
    // owns a fresh action even when its counts and message are identical.
    const refreshing = previous?.result === result;
    const { current, affected, available, unavailable } = currentOutcomes(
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
    const messages = [];
    if (unavailable) messages.push(coverage(checked, result.skills.length));
    messages.push(...outcomeMessages({ applied, available, unavailable }));
    if (messages.length) {
      publish(
        {
          kind: unavailable ? "warning" : available ? "info" : "success",
          message: messages.join(" "),
          action: unavailable
            ? {
                label: "View affected Skills",
                disabled: () => !library.idle(),
                run: () => inspect(affected),
              }
            : undefined,
        },
        unavailable || available
          ? { kind: "result", result, affected }
          : undefined,
        refreshing
      );
      return;
    }

    if (
      !skills.length ||
      checked !== result.skills.length ||
      current.length !== skills.length ||
      result.available ||
      skills.some((skill) => skill.update)
    ) {
      // A Skill may have been added or replaced while this check was running.
      publish({ kind: "info", message: "Update check finished." });
    } else {
      publish({
        kind: "success",
        message: result.resumed
          ? "No updates found across all batches."
          : "All Skills are up to date.",
      });
    }
  }

  watch(library.skills, (skills) => {
    if (!skills?.length) announceWait();
    // Only following a new warning can add Skills to an open inspection.
    if (skills && inspection.value) {
      const remaining = remainingFailures(skills, inspection.value);
      if (remaining.length) inspection.value = remaining;
      else showAllSkills();
    }
    const current = currentNotice();
    if (current?.kind === "result") {
      if (!skills) {
        if (owner?.action) publish({ ...owner, action: undefined }, current);
        return;
      }
      showCheckResult(skills, current.result, current);
    } else if (
      skills &&
      current?.kind === "failure" &&
      current.interruption &&
      !checking.value
    ) {
      const snapshot = current.interruption.skills;
      // Drop obsolete actions immediately. Only the engine knows how the
      // changed revisions count towards coverage across interrupted batches.
      showInterruption(current.interruption, current.applied, true);
      if (
        skills.length !== snapshot.length ||
        matchingSkills(skills, snapshot).length !== skills.length
      )
        void refreshWait();
    }
  });

  function showFailure(message: string, applied: number, recover: boolean) {
    publish(
      {
        kind: "error",
        message: applied ? `${appliedMessage(applied)} ${message}` : message,
      },
      recover ? { kind: "failure", applied } : undefined
    );
  }

  // Never interrupt a local change or a confirmation dialog when a check finishes.
  watchEffect(async (onCleanup) => {
    const check = updateCheck.value;
    if (check.kind !== "finished" || !library.idle()) return;
    // A local change or a newer result invalidates this read. Resume when idle.
    let stale = false;
    onCleanup(() => {
      stale = true;
    });
    const { result, manual } = check;
    try {
      const [overview, interruption] = await Promise.all([
        library.readOverview(),
        result.kind === "error" ? result.interruption : undefined,
      ]);
      if (stale) return;
      library.applyOverview(overview);
      if (result.kind !== "skipped") library.scheduledError();
      if (result.kind === "skipped" && manual === "tray") {
        publish({
          kind: "info",
          message: overview.skills.length
            ? "No check ran. Try again when Check for Updates is available."
            : "No Skills to check.",
        });
      } else if (result.kind === "error") {
        if (interruption) {
          showInterruption(interruption, manual ? check.manualApplied : 0);
        } else if (manual) {
          showFailure(result.message, check.manualApplied, true);
        } else {
          dismiss(checkToastId, "error");
          library.scheduledError(result.message);
        }
      } else if (result.kind === "completed") {
        if (manual) {
          showCheckResult(overview.skills, {
            ...result,
            applied: check.manualApplied,
          });
        } else {
          const previous = currentNotice();
          if (previous?.kind === "result" && previous.affected.length) {
            showCheckResult(
              overview.skills,
              {
                ...result,
                applied: previous.result.applied,
              },
              previous
            );
          } else dismiss(checkToastId);
        }
      }
    } catch (error) {
      if (stale) return;
      const message = `Loadout couldn't refresh your Library: ${messageOf(error)}`;
      if (manual)
        showFailure(message, check.manualApplied, result.kind === "error");
      else library.scheduledError(message);
    }
    updateCheck.value = { kind: "idle" };
  });

  return {
    wait,
    refreshWait,
    tick,
    checking,
    refreshingCheck,
    checkUnavailable,
    showProgress,
    checkForUpdates,
    inspection,
    inspect,
    showAllSkills,
  };
}
