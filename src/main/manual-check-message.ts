import type {
  CheckOutcome,
  CompletedUpdateCheck,
  SkippedUpdateCheck,
  UpdateCheckFailure,
} from "../shared/loadout-bridge";
import {
  coverage,
  isGitHubLimit,
  limitMessage,
  outcomeMessages,
  tryAgainAt,
} from "../shared/update-messages";

function completedMessages(result: CompletedUpdateCheck) {
  const messages = outcomeMessages(result);

  if (messages.length) {
    return messages;
  }

  const { checked } = result;

  return [
    `Checked ${checked} ${checked === 1 ? "Skill" : "Skills"}. No updates found.`,
  ];
}

/** How far a check got before it stopped, and when to try again. */
function progressMessages({
  kind,
  state,
}: SkippedUpdateCheck | UpdateCheckFailure) {
  const messages = [];

  if (state?.interruption) {
    const { checked, total } = state.interruption;

    if (checked !== total || kind === "error") {
      messages.push(coverage(checked, total));
    }

    messages.push(...outcomeMessages(state.interruption));
  }

  if (state?.kind === "waiting") {
    messages.push(tryAgainAt(state.retryAt));
  }

  return messages;
}

function skippedMessages(result: SkippedUpdateCheck) {
  return [
    result.reason === "no-skills" ? "No Skills to check." : "No check ran.",
    ...progressMessages(result),
  ];
}

function failureMessages(result: UpdateCheckFailure) {
  const failed = "Couldn't finish checking for updates.";
  const progress = progressMessages(result);

  return isGitHubLimit(result.state?.interruption?.reason)
    ? [failed, limitMessage, ...progress]
    : [failed, ...progress, result.message];
}

function messagesFor(result: CheckOutcome) {
  switch (result.kind) {
    case "completed":
      return completedMessages(result);
    case "skipped":
      return skippedMessages(result);
    case "error":
      return failureMessages(result);
  }
}

export function manualCheckMessage(result: CheckOutcome) {
  return messagesFor(result).join(" ");
}
