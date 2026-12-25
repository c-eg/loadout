import { watch, type Ref } from "vue";
import type { LibrarySkill } from "../../../shared/loadout-bridge";
import { useAnnouncement } from "../announcements";
import type { CheckWait } from "./update-check-wait";

// Another read of the same state mustn't withdraw what was said about it.
function isSameWait(next: CheckWait, previous: CheckWait) {
  if (next.kind === "ready") return previous.kind === "ready";
  return (
    next.kind === "waiting" &&
    previous.kind === "waiting" &&
    previous.retryAt === next.retryAt &&
    previous.origin === next.origin
  );
}

// Tells a screen reader when the user can check for updates again.
export function useWaitAnnouncement(
  wait: Readonly<Ref<CheckWait>>,
  skills: () => LibrarySkill[] | undefined,
  // Failure notifications include the deadline and, if there is one, the retry.
  isExplained: () => boolean
) {
  const announce = useAnnouncement();

  watch(wait, (next, previous) => {
    if (isSameWait(next, previous)) return;
    if (next.kind === "waiting" && next.origin === "manual")
      return announce(next.announcement);
    const over =
      next.kind === "ready" &&
      previous.kind === "waiting" &&
      previous.origin !== "silent";
    if (over && skills()?.length && !isExplained())
      return announce("You can check for updates again.");
    announce();
  });

  watch(skills, (some) => {
    if (!some?.length) announce();
  });
}
