import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { messageOf } from "../../shared/error-message";

// Where a change keeps a folder while it isn't at its own path: a new copy
// before it goes there, or what was there before it.
export function workingFolderFor(
  parentFolder: string,
  skillName: string,
  purpose: "staging" | "displaced"
): string {
  // An Unmanaged Skill's name can be as long as a drive allows.
  const start = [...skillName].slice(0, 40).join("");

  return join(parentFolder, `.${start}.${randomUUID()}.loadout-${purpose}`);
}

// The rest of the message names files as they were called while being deleted.
export function reasonOf(error: unknown): string {
  const [reason = ""] = messageOf(error).split(", ");

  return reason;
}
