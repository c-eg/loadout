import type { CompletedUpdateCheck } from "../core/api";

export function coverage(checked: number, total: number) {
  return `Checked ${checked} of ${total} ${total === 1 ? "Skill" : "Skills"}.`;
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
  if (applied) messages.push(appliedMessage(applied));
  if (available)
    messages.push(
      `${available} ${available === 1 ? "update" : "updates"} available.`
    );
  if (unavailable)
    messages.push(
      `${unavailable} ${unavailable === 1 ? "Source" : "Sources"} unavailable.`
    );
  return messages;
}
