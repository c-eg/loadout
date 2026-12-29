import type { UpdateCheckInterruption } from "../../../shared/loadout-bridge";
import {
  coverage,
  isGitHubLimit,
  limitMessage,
  outcomeMessages,
  tryAgainAt,
} from "../../../shared/update-messages";
import type { CheckWaiting } from "./update-check-wait";

function describeReason(
  reason: UpdateCheckInterruption["reason"],
  waiting?: CheckWaiting
) {
  if (isGitHubLimit(reason) || (reason === "network" && waiting?.github)) {
    return limitMessage;
  }

  switch (reason) {
    case "failed":
      return "Loadout couldn't finish checking for updates.";
    case "connection":
      return "Loadout couldn't use your GitHub CLI connection.";
    case "network":
      return "GitHub couldn't be reached. Check your internet connection.";
  }
}

export function describeInterruption(
  { reason, checked, total }: UpdateCheckInterruption,
  outcomes: Parameters<typeof outcomeMessages>[0],
  waiting?: CheckWaiting
): string {
  const messages = [
    describeReason(reason, waiting),
    coverage(checked, total),
    ...outcomeMessages(outcomes),
  ];

  if (waiting) {
    messages.push(tryAgainAt(waiting.retryAt));
  }

  return messages.join(" ");
}
