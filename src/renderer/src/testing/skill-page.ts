import userEvent, { type UserEvent } from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import type { CoreEngine } from "../../../core/api";
import type { CoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { openSkill } from "./loadout-queries";
import { renderLoadout } from "./render-loadout";

export const modifiedFiles = { ...pdfToolsFiles, ...pdfToolsLocalChange };

export async function answer(user: UserEvent, title: string, name: string) {
  const dialog = await screen.findByRole("alertdialog", { name: title });
  await user.click(within(dialog).getByRole("button", { name }));
}

export function skillPageSteps(sandbox: CoreSandbox) {
  async function openPdfTools(engine: CoreEngine = sandbox.launchEngine()) {
    const user = userEvent.setup();
    renderLoadout(engine);
    const page = await openSkill(user, "pdf-tools");

    return { user, page, within: within(page) };
  }

  // Not one of the user's Library Skills, and in two AI tools.
  async function openNotes(engine: CoreEngine = sandbox.launchEngine()) {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);

    for (const id of ["claude-code", "cursor"] as const) {
      await sandbox.seedTargetFolder(id, "notes", slidesFiles);
    }

    const user = userEvent.setup();
    renderLoadout(engine);

    return { user, page: await openSkill(user, "notes") };
  }

  async function installInClaudeAndCursor() {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
  }

  function cursorFiles() {
    return filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"));
  }

  return { openPdfTools, openNotes, installInClaudeAndCursor, cursorFiles };
}
