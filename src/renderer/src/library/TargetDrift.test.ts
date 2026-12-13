import { readdir, rm } from "node:fs/promises";
import userEvent from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { pdfToolsFiles } from "../../../core/testing/skill-fixtures";
import { findManagedSkillRow, waitForSwitch } from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();

async function findCopyNotice(targetName: string) {
  return within(await findManagedSkillRow("pdf-tools")).findByRole("group", {
    name: `pdf-tools in ${targetName}`,
  });
}

async function editCursorCopy() {
  return sandbox.seedTargetFolder("cursor", "pdf-tools", {
    "reference/forms.md": "# My own form notes",
  });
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
      name: "Cursor",
    })
  );
  return screen.findByRole("alertdialog", {
    name: "Cursor's copy of pdf-tools has changes made outside loadout",
  });
}

const editedFiles = {
  ...pdfToolsFiles,
  "reference/forms.md": "# My own form notes",
};

async function installInClaudeCodeAndCursor() {
  await sandbox.enableTargets("claude-code", "cursor");
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
    "claude-code",
    "cursor",
  ]);
}

describe("showing Target copies that drifted from the Library", () => {
  it("badges a copy edited outside loadout as Modified, but not one where Finder or Explorer only added metadata files", async () => {
    await installInClaudeCodeAndCursor();
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      ".DS_Store": "Finder view settings",
      "reference/Thumbs.db": "Explorer thumbnails",
    });
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "reference/forms.md": "# My own form notes",
    });
    renderLoadout(sandbox.launchEngine());

    const row = await findManagedSkillRow("pdf-tools");
    const cursorCopy = within(row).getByRole("group", {
      name: "pdf-tools in Cursor",
    });
    expect(within(cursorCopy).getByText("Modified")).toBeInTheDocument();
    expect(cursorCopy).toHaveTextContent(
      "Cursor's copy has changes made outside loadout."
    );
    expect(
      within(row).queryByRole("group", { name: "pdf-tools in Claude Code" })
    ).not.toBeInTheDocument();
    expect(within(row).getByRole("switch", { name: "Cursor" })).toBeChecked();
  });

  it("checks the copies again when the loadout window regains focus", async () => {
    await installInClaudeCodeAndCursor();
    renderLoadout(sandbox.launchEngine());
    await findManagedSkillRow("pdf-tools");
    await editCursorCopy();

    window.dispatchEvent(new Event("focus"));

    expect(await findCopyNotice("Cursor")).toHaveTextContent("Modified");
  });
});

describe("resolving a Modified copy", () => {
  it("discards its changes by replacing it with the Library copy once the user confirms", async () => {
    await installInClaudeCodeAndCursor();
    await editCursorCopy();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      within(await findCopyNotice("Cursor")).getByRole("button", {
        name: "Discard changes",
      })
    );
    const confirmation = screen.getByRole("alertdialog", {
      name: "Discard the changes to Cursor's copy of pdf-tools?",
    });
    expect(confirmation).toHaveAccessibleDescription(
      "loadout will replace it with the copy in your Library. This permanently deletes the changes made to it outside loadout."
    );
    await user.click(
      within(confirmation).getByRole("button", { name: "Discard changes" })
    );

    await expectCopyNoticeCleared("Cursor");
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
  });

  it("stops managing it and lists it as an Unmanaged Skill when the user keeps the local copy", async () => {
    await installInClaudeCodeAndCursor();
    const edited = await editCursorCopy();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      within(await findCopyNotice("Cursor")).getByRole("button", {
        name: "Keep local copy (stop managing)",
      })
    );

    const row = await findManagedSkillRow("pdf-tools");
    await waitForSwitch("Cursor", "off", row);
    expect(
      within(row).getByRole("switch", { name: "Claude Code" })
    ).toBeChecked();
    expect(
      within(row).queryByRole("group", { name: "pdf-tools in Cursor" })
    ).not.toBeInTheDocument();
    const unmanaged = screen.getByRole("region", { name: "Unmanaged Skills" });
    expect(
      within(unmanaged).getByRole("listitem", { name: "pdf-tools in Cursor" })
    ).toBeInTheDocument();
    expect(await filesIn(edited)).toEqual(editedFiles);
  });

  it("leaves it as it is when the user cancels Discard changes", async () => {
    await installInClaudeCodeAndCursor();
    await editCursorCopy();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      within(await findCopyNotice("Cursor")).getByRole("button", {
        name: "Discard changes",
      })
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Cancel",
      })
    );

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(await findCopyNotice("Cursor")).toHaveTextContent("Modified");
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      editedFiles
    );
  });
});

describe("resolving a Missing copy", () => {
  it("badges a copy deleted outside loadout as Missing and re-copies it from the Library on Restore", async () => {
    await installInClaudeCodeAndCursor();
    await rm(sandbox.skillFolderIn("cursor", "pdf-tools"), { recursive: true });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    const notice = await findCopyNotice("Cursor");
    expect(within(notice).getByText("Missing")).toBeInTheDocument();
    expect(notice).toHaveTextContent(
      "Cursor's copy was deleted outside loadout."
    );
    await user.click(within(notice).getByRole("button", { name: "Restore" }));

    await expectCopyNoticeCleared("Cursor");
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
  });

  it("turns the Skill off in that Target on Turn off for this Target", async () => {
    await installInClaudeCodeAndCursor();
    await rm(sandbox.skillFolderIn("cursor", "pdf-tools"), { recursive: true });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      within(await findCopyNotice("Cursor")).getByRole("button", {
        name: "Turn off for this Target",
      })
    );

    const row = await findManagedSkillRow("pdf-tools");
    await waitForSwitch("Cursor", "off", row);
    expect(
      within(row).queryByRole("group", { name: "pdf-tools in Cursor" })
    ).not.toBeInTheDocument();
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
  });
});

describe("turning a Skill off where its copy has local changes", () => {
  it("warns even when the copy changed after the Library was opened, and keeps it when the user cancels", async () => {
    await installInClaudeCodeAndCursor();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findManagedSkillRow("pdf-tools");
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
        name: "Cursor",
      })
    ).toBeChecked();
    expect(await filesIn(edited)).toEqual(editedFiles);
  });

  it("deletes the copy and its changes only when the user confirms", async () => {
    await installInClaudeCodeAndCursor();
    await editCursorCopy();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    const warning = await turnOffInCursor(user);
    await user.click(
      within(warning).getByRole("button", { name: "Delete and turn off" })
    );

    await waitForSwitch(
      "Cursor",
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

    const warning = await turnOffInCursor(user);
    await user.click(
      within(warning).getByRole("button", {
        name: "Keep local copy (stop managing)",
      })
    );

    await waitForSwitch(
      "Cursor",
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
  it("warns that the Modified copy stays on disk, and leaves it there as an Unmanaged Skill", async () => {
    await installInClaudeCodeAndCursor();
    const edited = await editCursorCopy();
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      within(await findManagedSkillRow("pdf-tools")).getByRole("button", {
        name: "Remove from Library",
      })
    );
    const confirmation = screen.getByRole("alertdialog", {
      name: "Remove pdf-tools from your Library?",
    });
    expect(confirmation).toHaveAccessibleDescription(
      "loadout will delete pdf-tools from your Library and remove its copy from Claude Code. Its copy in Cursor has changes made outside loadout, so loadout will leave it on disk."
    );
    await user.click(
      within(confirmation).getByRole("button", { name: "Remove from Library" })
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
