import type {
  CompletedUpdateCheck,
  UpdateCheckInterruption,
} from "../core/api";

export const limitMessage = "GitHub limits how often Loadout can check.";

export function isGitHubLimit(reason?: UpdateCheckInterruption["reason"]) {
  return reason === "github" || reason === "reserve" || reason === "oversized";
}

export function coverage(checked: number, total: number) {
  return `Checked ${checked} of ${total} ${total === 1 ? "Skill" : "Skills"}.`;
}

// Rounded up to the minute, because it's too early until then.
export function clockTime(at: number) {
  const minute = 60_000;

  return new Date(Math.ceil(at / minute) * minute).toLocaleTimeString([], {
    timeStyle: "short",
  });
}

export function tryAgainAt(at: number) {
  return `Try again at ${clockTime(at)}.`;
}

export function appliedMessage(count: number) {
  return `${count} ${count === 1 ? "Skill" : "Skills"} updated automatically.`;
}

export function outcomeMessages({
  applied,
  available,
  unavailable,
}: Pick<CompletedUpdateCheck, "applied" | "available" | "unavailable">) {
  const messages = [];

  if (applied) {
    messages.push(appliedMessage(applied));
  }

  if (available) {
    messages.push(
      `${available} ${available === 1 ? "update" : "updates"} available.`
    );
  }

  if (unavailable) {
    messages.push(
      `Couldn't check ${unavailable} ${unavailable === 1 ? "Skill" : "Skills"}.`
    );
  }

  return messages;
}
