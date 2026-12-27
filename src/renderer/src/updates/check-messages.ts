import type { UpdateCheckInterruption } from "../../../shared/loadout-bridge";
import { coverage, outcomeMessages } from "../../../shared/update-messages";
import type { CheckWaiting } from "./update-check-wait";

export const reserveMessage =
  "Loadout paused this check to reserve five GitHub requests for other operations.";

function explain(
  reason: UpdateCheckInterruption["reason"],
  waiting?: CheckWaiting
) {
  switch (reason) {
    case "failed":
      return "Loadout couldn't finish checking for updates.";
    case "connection":
      return "Loadout can't use your GitHub CLI connection. Settings says why.";
    case "oversized":
      return `This Library needs more than one GitHub allowance window. ${reserveMessage}`;
    case "reserve":
      return reserveMessage;
    default:
      return reason === "github" || waiting?.github
        ? "GitHub's rate limit interrupted this check."
        : "GitHub couldn't be reached. Check your internet connection.";
  }
}

export function describeInterruption(
  { reason, checked, total, retryAt }: UpdateCheckInterruption,
  outcomes: Parameters<typeof outcomeMessages>[0],
  waiting?: CheckWaiting
): string {
  const time = new Date(waiting?.retryAt ?? retryAt).toLocaleTimeString();
  return [
    explain(reason, waiting),
    coverage(checked, total),
    ...outcomeMessages(outcomes),
    waiting ? `You can retry at ${time}.` : "You can retry now.",
  ].join(" ");
}
