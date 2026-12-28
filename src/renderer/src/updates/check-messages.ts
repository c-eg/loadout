import type { UpdateCheckInterruption } from "../../../shared/loadout-bridge";
import {
  coverage,
  outcomeMessages,
  tryAgainAt,
} from "../../../shared/update-messages";
import type { CheckWaiting } from "./update-check-wait";

export const limitMessage = "GitHub limits how often Loadout can check.";

function explain(
  reason: UpdateCheckInterruption["reason"],
  waiting?: CheckWaiting
) {
  switch (reason) {
    case "failed":
      return "Loadout couldn't finish checking for updates.";
    case "connection":
      return "Loadout couldn't use your GitHub CLI connection.";
    case "oversized":
    case "reserve":
    case "github":
      return limitMessage;
    default:
      return waiting?.github
        ? limitMessage
        : "GitHub couldn't be reached. Check your internet connection.";
  }
}

export function describeInterruption(
  { reason, checked, total }: UpdateCheckInterruption,
  outcomes: Parameters<typeof outcomeMessages>[0],
  waiting?: CheckWaiting
): string {
  const messages = [
    explain(reason, waiting),
    coverage(checked, total),
    ...outcomeMessages(outcomes),
  ];
  if (waiting) messages.push(tryAgainAt(waiting.retryAt));
  return messages.join(" ");
}
