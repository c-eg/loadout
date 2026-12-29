import { computed, onMounted, onUnmounted, shallowRef } from "vue";
import { messageOf } from "../../../shared/error-message";
import type {
  CheckOutcome,
  LibrarySkill,
  UpdateCheckFailure,
} from "../../../shared/loadout-bridge";
import { useAnnouncement } from "../announcements";
import { useLoadoutBridge } from "../loadout-bridge";
import { useCheckNotice } from "./check-notice";
import {
  useCheckReport,
  type ReportLibrary,
  type UpdateCheck,
} from "./check-report";
import { useUpdateCheckWait } from "./update-check-wait";
import { useWaitAnnouncement } from "./wait-announcement";

interface Library extends ReportLibrary {
  skills: () => LibrarySkill[] | undefined;
  setUpGitHub: () => void;
  openUpdates: () => void;
}

function explained(result: UpdateCheckFailure, what: string) {
  return { ...result, message: `${what}: ${result.message}` };
}

export function useUpdateChecks(library: Library) {
  const bridge = useLoadoutBridge();
  const {
    wait,
    lastCheckedAt,
    refreshWait: readWait,
    afterCheck,
    latestInterruption,
  } = useUpdateCheckWait();
  const updateCheck = shallowRef<UpdateCheck>({ kind: "idle" });
  const checking = computed(() => updateCheck.value.kind !== "idle");
  const refreshingCheck = computed(() => updateCheck.value.kind === "finished");
  const checkUnavailable = computed(
    () => checking.value || wait.value.kind !== "ready"
  );

  function canCheck() {
    return (
      !checkUnavailable.value && library.idle() && !!library.skills()?.length
    );
  }

  const showProgress = computed(
    () =>
      updateCheck.value.kind === "checking" && updateCheck.value.showProgress
  );
  useAnnouncement(() =>
    showProgress.value ? "Checking for updates…" : undefined
  );

  const notice = useCheckNotice({
    skills: library.skills,
    wait,
    checking,
    canCheck,
    checkForUpdates: () => void checkForUpdates(),
    refreshWait: () => void refreshWait(),
    setUpGitHub: library.setUpGitHub,
    openUpdates: library.openUpdates,
  });
  useWaitAnnouncement(wait, library.skills, () => {
    const check = updateCheck.value;

    return (
      notice.hasInterruption() ||
      (check.kind === "finished" && check.result.kind === "error")
    );
  });

  async function refreshWait() {
    const check = updateCheck.value;
    const interruption = await readWait();

    if (!interruption || check !== updateCheck.value || checking.value) {
      return;
    }

    notice.recall(interruption);
  }

  function onFocus() {
    void refreshWait();
  }

  onMounted(() => {
    window.addEventListener("focus", onFocus);
    void refreshWait();
  });

  let progressTimer: number | undefined;
  onUnmounted(() => {
    window.removeEventListener("focus", onFocus);
    window.clearTimeout(progressTimer);
  });

  async function checkForUpdates() {
    if (!canCheck()) {
      return;
    }

    notice.endStartup();
    updateCheck.value = { kind: "checking", showProgress: false };
    progressTimer = window.setTimeout(() => {
      updateCheck.value = { kind: "checking", showProgress: true };
    }, 200);

    try {
      const result = await bridge.checkForUpdates();

      if (result.kind === "background") {
        finishBackground();
      } else {
        finishManual("library", result);
      }
    } catch (error) {
      finishManual("library", { kind: "error", message: messageOf(error) });
    } finally {
      window.clearTimeout(progressTimer);
    }
  }

  function finishManual(source: "library" | "tray", result: CheckOutcome) {
    afterCheck(
      result.kind === "error" ? "failure" : "manual",
      result.kind === "completed" ? undefined : result.state
    );
    updateCheck.value = {
      kind: "finished",
      manual: source,
      manualApplied: result.kind === "completed" ? result.applied : 0,
      result:
        result.kind === "error"
          ? explained(result, "Loadout couldn't check for updates")
          : result,
    };
  }

  // The window was out of sight, so the main process sent any notification.
  function finishBackground() {
    notice.clear();
    afterCheck("silent");
    updateCheck.value = {
      kind: "finished",
      manual: false,
      result: { kind: "background" },
    };
  }

  const unsubscribe = bridge.onCheckFinished((event) => {
    // The latest check can resolve earlier failures or pending updates, but
    // cannot undo changes already made by the manual check behind a dialog.
    notice.endStartup();
    const pending = updateCheck.value;

    if (pending.kind === "checking") {
      return;
    }

    const deferred =
      pending.kind === "finished" &&
      pending.manual &&
      pending.result.kind !== "skipped"
        ? pending
        : undefined;

    if (
      deferred &&
      (event.kind === "background" ||
        (event.kind === "manual" && event.result.kind === "skipped"))
    ) {
      afterCheck("silent");

      return;
    }

    if (event.kind === "background") {
      return finishBackground();
    }

    if (event.kind === "manual") {
      return finishManual("tray", event.result);
    }

    afterCheck("silent", event.kind === "error" ? event.state : undefined);
    const result =
      event.kind === "error"
        ? explained(event, "Automatic update check failed")
        : event;
    updateCheck.value = deferred
      ? { ...deferred, result }
      : { kind: "finished", manual: false, result };
  });
  onUnmounted(unsubscribe);

  useCheckReport({ updateCheck, library, notice, latestInterruption });

  return {
    wait,
    lastCheckedAt,
    refreshWait,
    checking,
    refreshingCheck,
    checkUnavailable,
    showProgress,
    checkForUpdates,
  };
}

export type UpdateChecks = ReturnType<typeof useUpdateChecks>;
