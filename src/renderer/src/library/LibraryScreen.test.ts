import { readdir } from "node:fs/promises";
import userEvent from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { pdfToolsFiles } from "../../../core/testing/skill-fixtures";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();

async function findSkillRow(name: string) {
  return screen.findByRole("listitem", { name });
}

async function findUnmanagedSkills() {
  return screen.findByRole("region", { name: "Unmanaged Skills" });
}

describe("turning a Skill on or off per Target", () => {
  it("turns a Skill off in one Target from its Library row and keeps it in the Library", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    const row = await findSkillRow("pdf-tools");
    expect(
      within(row).getByRole("switch", { name: "Claude Code" })
    ).toBeChecked();
    await user.click(within(row).getByRole("switch", { name: "Cursor" }));

    expect(
      await screen.findByText("pdf-tools is no longer active in Cursor.")
    ).toHaveRole("status");
    const updatedRow = await findSkillRow("pdf-tools");
    expect(
      within(updatedRow).getByRole("switch", { name: "Cursor" })
    ).not.toBeChecked();
    expect(
      within(updatedRow).getByRole("switch", { name: "Claude Code" })
    ).toBeChecked();
    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", activeTargets: [{ id: "claude-code" }] },
    ]);
  });

  it("keeps a parked Skill in the Library and turns it on in a Target from its row", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    const row = await findSkillRow("pdf-tools");
    expect(
      within(row).getByText("Not active in any Target")
    ).toBeInTheDocument();
    await user.click(within(row).getByRole("switch", { name: "Claude Code" }));

    expect(
      await screen.findByText("pdf-tools is now active in Claude Code.")
    ).toHaveRole("status");
    const updatedRow = await findSkillRow("pdf-tools");
    expect(
      within(updatedRow).getByRole("switch", { name: "Claude Code" })
    ).toBeChecked();
    expect(
      within(updatedRow).queryByText("Not active in any Target")
    ).not.toBeInTheDocument();
  });

  it("asks before turning a Skill on over a same-named Unmanaged Skill, and leaves it alone when the user skips that Target", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const unmanaged = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "my own version",
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      within(await findSkillRow("pdf-tools")).getByRole("switch", {
        name: "Cursor",
      })
    );
    const prompt = await screen.findByRole("alertdialog", {
      name: "Cursor already has an Unmanaged Skill named pdf-tools",
    });
    await user.click(
      within(prompt).getByRole("button", { name: "Skip that Target" })
    );

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(
      await screen.findByText(
        "Skipped Cursor. Its Unmanaged Skill pdf-tools was left as it is."
      )
    ).toHaveRole("status");
    expect(
      within(await findSkillRow("pdf-tools")).getByRole("switch", {
        name: "Cursor",
      })
    ).not.toBeChecked();
    expect(await filesIn(unmanaged)).toEqual({ "SKILL.md": "my own version" });
  });

  it("overwrites a same-named Unmanaged Skill with the Library copy when the user chooses to", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const unmanaged = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "my own version",
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      within(await findSkillRow("pdf-tools")).getByRole("switch", {
        name: "Cursor",
      })
    );
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Overwrite unmanaged folder",
      })
    );

    expect(
      await screen.findByText("pdf-tools is now active in Cursor.")
    ).toHaveRole("status");
    expect(
      within(await findSkillRow("pdf-tools")).getByRole("switch", {
        name: "Cursor",
      })
    ).toBeChecked();
    expect(await filesIn(unmanaged)).toEqual(pdfToolsFiles);
  });

  it("still asks when the same-named Unmanaged Skill appeared after the Library was opened", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const row = await findSkillRow("pdf-tools");
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "my own version",
    });

    await user.click(within(row).getByRole("switch", { name: "Cursor" }));

    expect(
      await screen.findByRole("alertdialog", {
        name: "Cursor already has an Unmanaged Skill named pdf-tools",
      })
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("when a change can't be made", () => {
  it("explains why and leaves the switch as it was", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    const user = userEvent.setup();
    renderLoadout({
      ...sandbox.launchEngine(),
      setSkillActiveInTarget: () =>
        Promise.reject(new Error("the disk is full")),
    });

    await user.click(
      within(await findSkillRow("pdf-tools")).getByRole("switch", {
        name: "Cursor",
      })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "loadout couldn't change pdf-tools in Cursor: the disk is full"
    );
    expect(
      within(await findSkillRow("pdf-tools")).getByRole("switch", {
        name: "Cursor",
      })
    ).toBeChecked();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("explains why an Unmanaged Skill's folder couldn't be opened", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const user = userEvent.setup();
    renderLoadout({
      ...sandbox.launchEngine(),
      openUnmanagedSkillFolder: () =>
        Promise.reject(new Error("no file manager is available")),
    });

    await user.click(
      await screen.findByRole("button", { name: "Open folder" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "loadout couldn't open the notes folder: no file manager is available"
    );
  });
});

describe("removing a Skill from the Library", () => {
  it("keeps the Skill when the user cancels the confirmation", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      within(await findSkillRow("pdf-tools")).getByRole("button", {
        name: "Remove from Library",
      })
    );
    const confirmation = screen.getByRole("alertdialog", {
      name: "Remove pdf-tools from your Library?",
    });
    expect(confirmation).toHaveAccessibleDescription(
      "loadout will delete pdf-tools from your Library and remove its copy from Claude Code."
    );
    await user.click(
      within(confirmation).getByRole("button", { name: "Cancel" })
    );

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("listitem", { name: "pdf-tools" })
    ).toBeInTheDocument();
    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      { name: "pdf-tools" },
    ]);
  });

  it("removes the Skill and its copies from enabled Targets once the user confirms", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      within(await findSkillRow("pdf-tools")).getByRole("button", {
        name: "Remove from Library",
      })
    );
    const confirmation = screen.getByRole("alertdialog", {
      name: "Remove pdf-tools from your Library?",
    });
    expect(confirmation).toHaveAccessibleDescription(
      "loadout will delete pdf-tools from your Library and remove its copies from Claude Code and Cursor."
    );
    await user.click(
      within(confirmation).getByRole("button", { name: "Remove from Library" })
    );

    expect(
      await screen.findByText("pdf-tools was removed from your Library.")
    ).toHaveRole("status");
    expect(
      screen.getByText(
        "Your Library is empty. Add a Skill from GitHub to get started."
      )
    ).toBeInTheDocument();
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
  });

  it("explains that the copy in a Target that isn't enabled stays on disk", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    await sandbox.launchEngine().setTargetEnabled("cursor", false);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      within(await findSkillRow("pdf-tools")).getByRole("button", {
        name: "Remove from Library",
      })
    );

    expect(
      screen.getByRole("alertdialog", {
        name: "Remove pdf-tools from your Library?",
      })
    ).toHaveAccessibleDescription(
      "loadout will delete pdf-tools from your Library and remove its copy from Claude Code. Its copy in Cursor stays on disk because Cursor isn't enabled."
    );
  });

  it("explains that a parked Skill has no copies to remove", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      within(await findSkillRow("pdf-tools")).getByRole("button", {
        name: "Remove from Library",
      })
    );

    expect(
      screen.getByRole("alertdialog", {
        name: "Remove pdf-tools from your Library?",
      })
    ).toHaveAccessibleDescription(
      "loadout will delete pdf-tools from your Library. It isn't active in any Target."
    );
  });
});

describe("Unmanaged Skills", () => {
  it("shows Skills in enabled Targets that loadout didn't install, badged as Unmanaged, and leaves out folders that aren't Skills", async () => {
    await sandbox.enableTargets("claude-code");
    const notes = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    await sandbox.seedTargetFolder("claude-code", "drafts", {
      "README.md": "# Not a Skill",
    });
    await sandbox.seedTargetFolder("claude-code", "synced", {
      "team-skill/SKILL.md": "synced from claude.ai",
    });
    renderLoadout(sandbox.launchEngine());

    const section = await findUnmanagedSkills();
    const rows = within(section).getAllByRole("listitem");
    expect(rows).toHaveLength(1);
    const [notesRow] = rows;
    expect(notesRow).toHaveAccessibleName("notes in Claude Code");
    expect(within(notesRow!).getByText("Unmanaged")).toBeInTheDocument();
    expect(within(notesRow!).getByText(notes)).toBeInTheDocument();
  });

  it("opens an Unmanaged Skill's folder in the OS file manager", async () => {
    await sandbox.enableTargets("claude-code");
    const notes = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    const row = within(await findUnmanagedSkills()).getByRole("listitem", {
      name: "notes in Claude Code",
    });
    await user.click(within(row).getByRole("button", { name: "Open folder" }));

    await vi.waitFor(() => expect(sandbox.openedFolders).toEqual([notes]));
  });

  it("deletes an Unmanaged Skill from disk only after the user confirms", async () => {
    await sandbox.enableTargets("claude-code");
    const notes = await sandbox.seedTargetFolder("claude-code", "notes", {
      "SKILL.md": "my notes Skill",
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const removeButton = within(
      within(await findUnmanagedSkills()).getByRole("listitem", {
        name: "notes in Claude Code",
      })
    ).getByRole("button", { name: "Remove" });

    await user.click(removeButton);
    const firstConfirmation = screen.getByRole("alertdialog", {
      name: "Remove notes from Claude Code?",
    });
    expect(firstConfirmation).toHaveAccessibleDescription(
      `This permanently deletes ${notes} from your computer. loadout didn't install this Skill, so it can't put it back.`
    );
    await user.click(
      within(firstConfirmation).getByRole("button", { name: "Cancel" })
    );
    expect(await filesIn(notes)).toEqual({ "SKILL.md": "my notes Skill" });

    await user.click(removeButton);
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Remove",
      })
    );

    expect(
      await screen.findByText("notes was removed from Claude Code.")
    ).toHaveRole("status");
    expect(
      screen.queryByRole("region", { name: "Unmanaged Skills" })
    ).not.toBeInTheDocument();
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
  });
});
