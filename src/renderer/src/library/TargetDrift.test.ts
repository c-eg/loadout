import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn, removePath } from "../../../core/testing/folder-files";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
} from "../../../core/testing/skill-fixtures";
import {
  expandManagedSkillRow,
  expectToast,
  findManagedSkillRow,
  managedSkillDetails,
  waitForSwitch,
} from "../testing/loadout-queries";
import { installWithMixedDrift } from "../testing/mixed-drift";
import { observeAnnouncements } from "../testing/announcements";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();

async function findCopyNotice(targetName: string) {
  return within(await findManagedSkillRow("pdf-tools")).findByRole("group", {
    name: `pdf-tools in ${targetName}`,
  });
}

async function editCursorCopy() {
  return sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
}

async function expectCopyNoticeCleared(targetName: string) {
  const row = await findManagedSkillRow("pdf-tools");
  await vi.waitFor(() =>
    expect(
      within(row).queryByRole("group", { name: `pdf-tools in ${targetName}` })
    ).not.toBeInTheDocument()
  );
}

async function turnOffInCursor(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    within(await findManagedSkillRow("pdf-tools")).getByRole("switch", {
      name: "Cursor — pdf-tools",
    })
  );
  return screen.findByRole("alertdialog", {
    name: "Cursor's copy of pdf-tools has changes made outside Loadout",
  });
}

const editedFiles = { ...pdfToolsFiles, ...pdfToolsLocalChange };

async function expectLibraryIntact() {
  expect(await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))).toEqual(
    pdfToolsFiles
  );
}

async function expectClaudeStillMissing(row: HTMLElement) {
  const toggle = within(row).getByRole("switch", {
    name: "Claude Code — pdf-tools",
  });
  expect(toggle).toBeChecked();
  expect(toggle).toHaveAccessibleDescription("Missing");
  expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
}

async function installInClaudeCodeAndCursor() {
  await sandbox.enableTargets("claude-code", "cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
    "claude-code",
    "cursor",
  ]);
}

describe("showing Target copies that drifted from the Library", () => {
  it("counts both drifted copies as active and restores only the Missing copy", async () => {
    await installWithMixedDrift(sandbox);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const row = within(await findManagedSkillRow("pdf-tools"));
    expect(row.getByText("Modified")).toBeVisible();
    expect(row.getByText("Missing")).toBeVisible();
    expect(row.getByText("2/2 AI tools")).toBeVisible();
    await expandManagedSkillRow("pdf-tools");
    const targets = within(row.getByRole("group", { name: "Active in" }));
    expect(targets.getByText("Modified")).toBeVisible();
    expect(targets.getByText("Missing")).toBeVisible();
    const cursor = targets.getByRole("switch", { name: "Cursor — pdf-tools" });
    const claude = targets.getByRole("switch", {
      name: "Claude Code — pdf-tools",
    });
    expect(cursor).toBeChecked();
    expect(cursor).toHaveAccessibleDescription("Modified");
    expect(claude).toBeChecked();
    expect(claude).toHaveAccessibleDescription("Missing");
    expect(row.getByText("2 AI tools need attention")).toBeVisible();
    const disclosure = row.getByRole("button", { name: "Collapse pdf-tools" });
    const details = managedSkillDetails(disclosure);
    expect(details).toContainElement(
      row.getByRole("group", { name: "Active in" })
    );
    expect(details).toContainElement(
      row.getByRole("group", { name: "pdf-tools in Cursor" })
    );
    await user.click(
      row.getByRole("button", { name: "Restore pdf-tools in Claude Code" })
    );
    await expectCopyNoticeCleared("Claude Code");
    expect(row.getByText("2/2 AI tools")).toBeVisible();
    expect(claude).toBeChecked();
    expect(claude).not.toHaveAccessibleDescription();
    expect(cursor).toBeChecked();
    expect(cursor).toHaveAccessibleDescription("Modified");
    expect(disclosure).toHaveFocus();
    expect(row.queryByText(/AI tools need attention/)).toBeNull();
    expect(row.queryByText("Missing")).toBeNull();
    expect(targets.getByText("Modified")).toBeVisible();
    expect(
      row.getByRole("button", {
        name: "Discard changes to pdf-tools in Cursor",
      })
    ).toBeEnabled();
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      editedFiles
    );
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
    await expectLibraryIntact();
  });

  it("badges a copy edited outside Loadout as Modified, but not one where Finder or Explorer only added metadata files", async () => {
    await installInClaudeCodeAndCursor();
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      ".DS_Store": "Finder view settings",
      "reference/Thumbs.db": "Explorer thumbnails",
    });
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "reference/forms.md": "# My own form notes",
    });
    renderLoadout(sandbox.launchEngine());
    const row = await expandManagedSkillRow("pdf-tools");
    const cursorCopy = within(row).getByRole("group", {
      name: "pdf-tools in Cursor",
    });
    expect(within(row).queryByText(/AI tools need attention/)).toBeNull();
    expect(cursorCopy).toHaveTextContent(
      "Cursor's copy has changes made outside Loadout."
    );
    expect(
      within(row).queryByRole("group", { name: "pdf-tools in Claude Code" })
    ).not.toBeInTheDocument();
    expect(
      within(row).getByRole("switch", { name: "Cursor — pdf-tools" })
    ).toBeChecked();
  });

  it("checks the copies again when the Loadout window regains focus", async () => {
    await installInClaudeCodeAndCursor();
    renderLoadout(sandbox.launchEngine());
    await expandManagedSkillRow("pdf-tools");
    await editCursorCopy();

    window.dispatchEvent(new Event("focus"));

    expect(await findCopyNotice("Cursor")).toHaveTextContent(
      "changes made outside Loadout"
    );
  });
});

describe("resolving a Modified copy", () => {
  it("keeps one of two Modified copies locally and leaves the other for review", async () => {
    await installInClaudeCodeAndCursor();
    const { cursor, claude } = await sandbox.modifyBothCopies("pdf-tools");
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const row = within(await findManagedSkillRow("pdf-tools"));
    expect(row.getByText("Modified")).toBeVisible();
    await expandManagedSkillRow("pdf-tools");
    expect(row.getByText("2 AI tools need attention")).toBeVisible();
    await user.click(
      within(await findCopyNotice("Cursor")).getByRole("button", {
        name: "Keep local copy of pdf-tools in Cursor",
      })
    );
    await expectCopyNoticeCleared("Cursor");
    expect(row.queryByText(/AI tools need attention/)).toBeNull();
    expect(
      row.getByRole("switch", { name: "Cursor — pdf-tools" })
    ).not.toBeChecked();
    expect(
      row.getByRole("switch", { name: "Claude Code — pdf-tools" })
    ).toHaveAccessibleDescription("Modified");
    expect(
      within(await findCopyNotice("Claude Code")).getByRole("button", {
        name: "Discard changes to pdf-tools in Claude Code",
      })
    ).toBeEnabled();
    expect(await filesIn(cursor)).toEqual({ ...pdfToolsFiles, local: "mine" });
    expect(await filesIn(claude)).toEqual({
      ...pdfToolsFiles,
      local: "also mine",
    });
  });

  it("replaces only the confirmed Modified copy and leaves the missing placement active", async () => {
    await installWithMixedDrift(sandbox);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const row = await expandManagedSkillRow("pdf-tools");

    await user.click(
      within(await findCopyNotice("Cursor")).getByRole("button", {
        name: "Discard changes to pdf-tools in Cursor",
      })
    );
    const confirmation = screen.getByRole("alertdialog", {
      name: "Discard the changes to Cursor's copy of pdf-tools?",
    });
    expect(confirmation).toHaveAccessibleDescription(
      "Loadout will replace it with the copy in your Library. This permanently deletes the changes made to it outside Loadout."
    );
    expect(
      within(confirmation).getByRole("button", { name: "Cancel" })
    ).toHaveFocus();
    const cursor = sandbox.skillFolderIn("cursor", "pdf-tools");
    expect(await filesIn(cursor)).toEqual(editedFiles);
    await user.click(
      within(confirmation).getByRole("button", { name: "Discard changes" })
    );

    await expectToast("Discarded local changes to pdf-tools in Cursor.");
    await expectCopyNoticeCleared("Cursor");
    expect(within(row).getByText("2/2 AI tools")).toBeVisible();
    expect(
      within(row).getByRole("switch", { name: "Cursor — pdf-tools" })
    ).toBeChecked();
    expect(await filesIn(cursor)).toEqual(pdfToolsFiles);
    await expectClaudeStillMissing(row);
    await expectLibraryIntact();
  });

  it("stops managing it and lists it as an Unmanaged Skill when the user keeps the local copy", async () => {
    await installWithMixedDrift(sandbox);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await expandManagedSkillRow("pdf-tools");

    await user.click(
      within(await findCopyNotice("Cursor")).getByRole("button", {
        name: "Keep local copy of pdf-tools in Cursor",
      })
    );

    const row = await findManagedSkillRow("pdf-tools");
    await waitForSwitch("Cursor — pdf-tools", "off", row);
    await expectToast(
      "Kept the local copy of pdf-tools in Cursor as an Unmanaged Skill."
    );
    expect(within(row).getByText("1/2 AI tools")).toBeVisible();
    await expectClaudeStillMissing(row);
    expect(
      within(row).queryByRole("group", { name: "pdf-tools in Cursor" })
    ).not.toBeInTheDocument();
    const unmanaged = screen.getByRole("region", { name: "Unmanaged Skills" });
    expect(
      within(unmanaged).getByRole("listitem", { name: "pdf-tools in Cursor" })
    ).toBeInTheDocument();
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      editedFiles
    );
    await expectLibraryIntact();
  });

  it("leaves it as it is when the user cancels Discard changes", async () => {
    await installWithMixedDrift(sandbox);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const row = await expandManagedSkillRow("pdf-tools");
    const discard = within(row).getByRole("button", {
      name: "Discard changes to pdf-tools in Cursor",
    });
    await user.click(discard);
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Cancel",
      })
    );

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(discard).toHaveFocus();
    expect(within(row).getByText("2/2 AI tools")).toBeVisible();
    expect(
      within(row).getByRole("switch", { name: "Cursor — pdf-tools" })
    ).toBeChecked();
    expect(await findCopyNotice("Cursor")).toHaveTextContent(
      "changes made outside Loadout"
    );
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      editedFiles
    );
    await expectClaudeStillMissing(row);
    await expectLibraryIntact();
  });
});

describe("resolving a Missing copy", () => {
  it("speaks only the Turn off toast when a copy disappears after opening the Library", async () => {
    await installInClaudeCodeAndCursor();
    renderLoadout(sandbox.launchEngine());
    const row = await expandManagedSkillRow("pdf-tools");
    const toggle = within(row).getByRole("switch", {
      name: "Cursor — pdf-tools",
    });
    await removePath(sandbox.skillFolderIn("cursor", "pdf-tools"));
    const messages = observeAnnouncements();
    await userEvent.click(toggle);
    await expectToast("Turned off pdf-tools in Cursor.");
    await waitForSwitch("Cursor — pdf-tools", "off", row);
    expect(messages).toEqual([]);
  });

  it("badges a copy deleted outside Loadout as Missing and re-copies it from the Library on Restore", async () => {
    await installInClaudeCodeAndCursor();
    await rm(sandbox.skillFolderIn("cursor", "pdf-tools"), { recursive: true });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await expandManagedSkillRow("pdf-tools");

    const notice = await findCopyNotice("Cursor");
    expect(
      screen.getByRole("switch", { name: "Cursor — pdf-tools" })
    ).toHaveAccessibleDescription("Missing");
    expect(notice).toHaveTextContent(
      "Cursor's copy was deleted outside Loadout."
    );
    await user.click(
      within(notice).getByRole("button", {
        name: "Restore pdf-tools in Cursor",
      })
    );

    await expectToast("Restored pdf-tools in Cursor.");
    await expectCopyNoticeCleared("Cursor");
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
  });

  it("turns off the Missing placement without recreating it or touching the Modified copy", async () => {
    await installWithMixedDrift(sandbox);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const row = await expandManagedSkillRow("pdf-tools");

    await user.click(
      within(await findCopyNotice("Claude Code")).getByRole("button", {
        name: "Turn off pdf-tools in Claude Code",
      })
    );

    await expectToast("Turned off pdf-tools in Claude Code.");
    await expectCopyNoticeCleared("Claude Code");
    expect(within(row).getByText("1/2 AI tools")).toBeVisible();
    expect(
      within(row).getByRole("switch", { name: "Claude Code — pdf-tools" })
    ).not.toBeChecked();
    const cursor = within(row).getByRole("switch", {
      name: "Cursor — pdf-tools",
    });
    expect(cursor).toBeChecked();
    expect(cursor).toHaveAccessibleDescription("Modified");
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      editedFiles
    );
    await expectLibraryIntact();
  });
});

describe("turning a Skill off where its copy has local changes", () => {
  it("warns even when the copy changed after the Library was opened, and keeps it when the user cancels", async () => {
    await installInClaudeCodeAndCursor();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await expandManagedSkillRow("pdf-tools");
    const edited = await editCursorCopy();

    const warning = await turnOffInCursor(user);
    expect(warning).toHaveAccessibleDescription(
      "Turning pdf-tools off in Cursor deletes that copy, including those changes. Keep the local copy instead to stop managing it and leave its files as they are."
    );
    await user.click(within(warning).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      within(await findManagedSkillRow("pdf-tools")).getByRole("switch", {
        name: "Cursor — pdf-tools",
      })
    ).toBeChecked();
    expect(await filesIn(edited)).toEqual(editedFiles);
  });

  it("deletes the copy and its changes only when the user confirms", async () => {
    await installInClaudeCodeAndCursor();
    await editCursorCopy();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await expandManagedSkillRow("pdf-tools");

    const warning = await turnOffInCursor(user);
    await user.click(
      within(warning).getByRole("button", { name: "Delete and turn off" })
    );

    await expectToast(
      "Deleted the Modified copy and turned off pdf-tools in Cursor."
    );
    await waitForSwitch(
      "Cursor — pdf-tools",
      "off",
      await findManagedSkillRow("pdf-tools")
    );
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
    expect(
      screen.queryByRole("region", { name: "Unmanaged Skills" })
    ).not.toBeInTheDocument();
  });

  it("keeps the local copy as an Unmanaged Skill when the user chooses to", async () => {
    await installInClaudeCodeAndCursor();
    const edited = await editCursorCopy();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await expandManagedSkillRow("pdf-tools");

    const warning = await turnOffInCursor(user);
    await user.click(
      within(warning).getByRole("button", {
        name: "Keep local copy (stop managing)",
      })
    );

    await waitForSwitch(
      "Cursor — pdf-tools",
      "off",
      await findManagedSkillRow("pdf-tools")
    );
    expect(
      within(
        screen.getByRole("region", { name: "Unmanaged Skills" })
      ).getByRole("listitem", { name: "pdf-tools in Cursor" })
    ).toBeInTheDocument();
    expect(await filesIn(edited)).toEqual(editedFiles);
  });
});

describe("removing a Skill from the Library while a copy has local changes", () => {
  it.each(["Keep local copy", "Remove from Library"])(
    "doesn't call a folder without SKILL.md an Unmanaged Skill after %s",
    async (action) => {
      await installInClaudeCodeAndCursor();
      const folder = sandbox.skillFolderIn("cursor", "pdf-tools");
      await rm(join(folder, "SKILL.md"));
      const user = userEvent.setup();
      renderLoadout(sandbox.launchEngine());
      const row = await expandManagedSkillRow("pdf-tools");
      const name =
        action === "Keep local copy"
          ? "Keep local copy of pdf-tools in Cursor"
          : "Remove from Library — pdf-tools";
      await user.click(within(row).getByRole("button", { name }));
      if (action === "Remove from Library")
        await user.click(
          within(screen.getByRole("alertdialog")).getByRole("button", {
            name: action,
          })
        );
      await expectToast(
        action === "Keep local copy"
          ? "Stopped managing pdf-tools in Cursor. Local files were left in place."
          : "Removed pdf-tools from your Library. The Modified copy in Cursor remains on disk."
      );
      expect(
        screen.queryByRole("region", { name: "Unmanaged Skills" })
      ).toBeNull();
      expect(await readdir(folder)).toEqual(["reference"]);
    }
  );

  it("warns that the Modified copy stays on disk, and leaves it there as an Unmanaged Skill", async () => {
    await installInClaudeCodeAndCursor();
    const edited = await editCursorCopy();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await expandManagedSkillRow("pdf-tools");

    await user.click(
      within(await findManagedSkillRow("pdf-tools")).getByRole("button", {
        name: "Remove from Library — pdf-tools",
      })
    );
    const confirmation = screen.getByRole("alertdialog", {
      name: "Remove pdf-tools from your Library?",
    });
    expect(confirmation).toHaveAccessibleDescription(
      "Loadout will delete pdf-tools from your Library and remove its copy from Claude Code. Its copy in Cursor has changes made outside Loadout, so Loadout will leave it on disk."
    );
    await user.click(
      within(confirmation).getByRole("button", { name: "Remove from Library" })
    );

    await expectToast(
      "Removed pdf-tools from your Library. The Modified copy in Cursor remains on disk as an Unmanaged Skill."
    );
    expect(
      within(
        await screen.findByRole("region", { name: "Unmanaged Skills" })
      ).getByRole("listitem", { name: "pdf-tools in Cursor" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("listitem", { name: "pdf-tools" })
    ).not.toBeInTheDocument();
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
    expect(await filesIn(edited)).toEqual(editedFiles);
  });
});
