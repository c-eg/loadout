import { readdir } from "node:fs/promises";
import userEvent from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { pdfToolsFiles } from "../../../core/testing/skill-fixtures";
import {
  expandManagedSkillRow,
  expectToast,
  findManagedSkillRow,
  managedSkillDetails,
  waitForSwitch,
} from "../testing/loadout-queries";
import { installWithMixedDrift } from "../testing/mixed-drift";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();

async function findUnmanagedSkills() {
  return screen.findByRole("region", { name: "Unmanaged Skills" });
}

describe("Managed Skill rows", () => {
  it("omits the populated Library introduction and counts both Modified and Missing placements", async () => {
    await installWithMixedDrift(sandbox);
    renderLoadout(sandbox.launchEngine());

    const row = within(await findManagedSkillRow("pdf-tools"));
    expect(screen.getByRole("heading", { name: "Library" })).toBeVisible();
    expect(
      screen.queryByText(/See which Skills are active in each AI tool/)
    ).toBeNull();
    expect(row.getByRole("button", { name: "Expand pdf-tools" })).toBeVisible();
    expect(row.getByText("Modified")).toBeVisible();
    expect(row.getByText("Missing")).toBeVisible();
    expect(row.getByText("2/2 AI tools")).toBeVisible();
  });

  it("opens the GitHub Source without changing the disclosure", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const row = within(await findManagedSkillRow("pdf-tools"));
    const link = row.getByRole("link", {
      name: "pdf-tools (opens in browser)",
    });
    expect(link).toHaveAttribute("href", "https://github.com/acme/pdf-tools");
    await user.click(link);
    await vi.waitFor(() =>
      expect(sandbox.openedUrls).toEqual(["https://github.com/acme/pdf-tools"])
    );
    await user.click(row.getByRole("button", { name: "Expand pdf-tools" }));
    await user.tab();
    expect(link).toHaveFocus();
    await user.keyboard("{Enter}");
    await vi.waitFor(() => expect(sandbox.openedUrls).toHaveLength(2));
    expect(
      row.getByRole("button", { name: "Collapse pdf-tools" })
    ).toBeVisible();
  });

  it.each([
    { url: "" },
    { url: "https://example.com/acme/pdf-tools" },
    { repository: "acme/..", url: "https://github.com/acme/.." },
    { repository: "-acme/tools", url: "https://github.com/-acme/tools" },
    { path: "docs/../tools" },
    { path: "docs//tools" },
    { path: "docs", branch: "." },
    { path: "docs", branch: "" },
    { path: "docs", branch: 42 },
    { path: 42 },
  ])("shows plain text for invalid Source metadata %j", async (invalid) => {
    const skill = await sandbox.installSkill(
      "acme/pdf-tools",
      pdfToolsFiles,
      []
    );
    Object.assign(skill.source, invalid);
    renderLoadout({
      ...sandbox.launchEngine(),
      getLibraryOverview: async () => ({
        skills: [skill],
        enabledTargets: [],
        unmanagedSkills: [],
      }),
    });
    const row = within(await findManagedSkillRow("pdf-tools"));
    expect(row.getByText("pdf-tools")).toBeVisible();
    expect(row.queryByRole("link")).toBeNull();
  });

  it("clears a failed Source launch on retry without opening the row", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const user = userEvent.setup();
    const engine = sandbox.launchEngine();
    renderLoadout({
      ...engine,
      openSkillSource: vi
        .fn<typeof engine.openSkillSource>(engine.openSkillSource)
        .mockRejectedValueOnce(new Error("No browser available.")),
    });
    const row = within(await findManagedSkillRow("pdf-tools"));
    const link = row.getByRole("link", {
      name: "pdf-tools (opens in browser)",
    });
    await user.click(link);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't open the Source: No browser available."
    );
    expect(link).toHaveFocus();
    await user.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(sandbox.openedUrls).toEqual(["https://github.com/acme/pdf-tools"])
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(link).toHaveFocus();
    expect(row.getByRole("button", { name: "Expand pdf-tools" })).toBeVisible();
  });

  it("keeps a Target change pending through a failed Source launch and retry", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const user = userEvent.setup();
    renderLoadout({
      ...engine,
      openSkillSource: vi
        .fn<typeof engine.openSkillSource>(engine.openSkillSource)
        .mockRejectedValueOnce(new Error("No browser available.")),
      async setSkillActiveInTarget(change) {
        await pending;
        return engine.setSkillActiveInTarget(change);
      },
    });
    const row = within(await expandManagedSkillRow("pdf-tools"));
    const toggle = row.getByRole("switch", { name: "Cursor — pdf-tools" });
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    const link = row.getByRole("link", {
      name: "pdf-tools (opens in browser)",
    });
    await user.click(link);
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(link);
    await vi.waitFor(() =>
      expect(sandbox.openedUrls).toEqual(["https://github.com/acme/pdf-tools"])
    );
    finish();
    await waitForSwitch("Cursor — pdf-tools", "on");
  });

  it.each(["disabled", "paused", "undetected"])(
    "shows a retained copy as not checked when its Target is %s",
    async (state) => {
      await sandbox.enableTargets("claude-code", "cursor");
      await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
      if (state === "disabled")
        await sandbox.launchEngine().setTargetEnabled("cursor", false);
      if (state === "undetected") await sandbox.hideAiTool("cursor");
      renderLoadout(
        state === "paused"
          ? sandbox.launchEngineWithOpenCodeClash("cursor")
          : sandbox.launchEngine()
      );
      const row = within(await expandManagedSkillRow("pdf-tools"));
      expect(row.getByText("1/2 AI tools (1 not checked)")).toBeVisible();
      expect(
        row.getByText("Loadout isn't checking the copy in Cursor.")
      ).toBeVisible();
      expect(
        row.queryByRole("switch", { name: "Cursor — pdf-tools" })
      ).toBeNull();
    }
  );

  it("keeps details collapsed until the user clicks the row or its disclosure", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    const row = within(await findManagedSkillRow("pdf-tools"));
    const toggle = row.getByRole("button", {
      name: "Expand pdf-tools",
      expanded: false,
    });
    const details = managedSkillDetails(toggle);
    expect(details).not.toBeVisible();
    expect(row.queryByRole("switch")).toBeNull();
    expect(row.queryByText("Fill in and merge PDF forms.")).toBeNull();
    await user.click(row.getByText("1/2 AI tools"));
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(details).toBeVisible();
    expect(details).toContainElement(
      row.getByRole("group", { name: "Active in" })
    );
    expect(details).toContainElement(
      row.getByRole("button", { name: "Remove from Library — pdf-tools" })
    );
    expect(
      row.getByRole("switch", { name: "Cursor — pdf-tools" })
    ).toBeChecked();
    expect(row.getByText("Fill in and merge PDF forms.")).toBeVisible();
    await user.click(toggle);
    expect(details).not.toBeVisible();
    expect(row.queryByRole("group", { name: "Active in" })).toBeNull();
    await user.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});

describe("turning a Skill on or off per Target", () => {
  it("turns a Skill off in one Target from its Library row and keeps it in the Library", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
    ]);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    const row = await expandManagedSkillRow("pdf-tools");
    expect(
      within(row).getByRole("switch", { name: "Claude Code — pdf-tools" })
    ).toBeChecked();
    await user.click(
      within(row).getByRole("switch", { name: "Cursor — pdf-tools" })
    );

    const updatedRow = await findManagedSkillRow("pdf-tools");
    await waitForSwitch("Cursor — pdf-tools", "off", updatedRow);
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    expect(
      within(updatedRow).getByRole("switch", {
        name: "Claude Code — pdf-tools",
      })
    ).toBeChecked();
    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", activeTargets: [{ id: "claude-code" }] },
    ]);
  });

  it("describes the shared Skills Folder when activating a Skill from the Library", async () => {
    await sandbox.enableTargets("codex");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    renderLoadout(sandbox.launchEngine());
    const row = within(await expandManagedSkillRow("pdf-tools"));
    expect(
      row.getByRole("switch", { name: "OpenAI Codex — pdf-tools" })
    ).toHaveAccessibleDescription(/also visible to Cursor/);
    expect(row.getByText(/also visible to Cursor/)).toBeVisible();
  });

  it("keeps a parked Skill in the Library and turns it on in a Target from its row", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    const row = await expandManagedSkillRow("pdf-tools");
    expect(
      within(row).getByText("Not active in any AI tool")
    ).toBeInTheDocument();
    await user.click(
      within(row).getByRole("switch", { name: "Claude Code — pdf-tools" })
    );

    const updatedRow = await findManagedSkillRow("pdf-tools");
    await waitForSwitch("Claude Code — pdf-tools", "on", updatedRow);
    expect(
      within(updatedRow).queryByText("Not active in any AI tool")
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
      within(await expandManagedSkillRow("pdf-tools")).getByRole("switch", {
        name: "Cursor — pdf-tools",
      })
    );
    const prompt = await screen.findByRole("alertdialog", {
      name: "Cursor already has an Unmanaged Skill named pdf-tools",
    });
    await user.click(
      within(prompt).getByRole("button", { name: "Skip this AI tool" })
    );

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(
      within(await findManagedSkillRow("pdf-tools")).getByRole("switch", {
        name: "Cursor — pdf-tools",
      })
    ).not.toBeChecked();
    expect(
      within(await findUnmanagedSkills()).getByRole("listitem", {
        name: "pdf-tools in Cursor",
      })
    ).toBeInTheDocument();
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
      within(await expandManagedSkillRow("pdf-tools")).getByRole("switch", {
        name: "Cursor — pdf-tools",
      })
    );
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Overwrite unmanaged folder",
      })
    );

    await waitForSwitch(
      "Cursor — pdf-tools",
      "on",
      await findManagedSkillRow("pdf-tools")
    );
    expect(
      screen.queryByRole("region", { name: "Unmanaged Skills" })
    ).not.toBeInTheDocument();
    expect(await filesIn(unmanaged)).toEqual(pdfToolsFiles);
  });

  it("explains why a Skill can't replace a folder that isn't a Skill, without offering to overwrite it", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const notes = { "notes.md": "mine" };
    const folder = await sandbox.seedTargetFolder("cursor", "pdf-tools", notes);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      within(await expandManagedSkillRow("pdf-tools")).getByRole("switch", {
        name: "Cursor — pdf-tools",
      })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't change pdf-tools in Cursor: Cursor already has a folder named pdf-tools that isn't a Skill"
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await filesIn(folder)).toEqual(notes);
  });

  it("still asks when the same-named Unmanaged Skill appeared after the Library was opened", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    const row = await expandManagedSkillRow("pdf-tools");
    await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      "SKILL.md": "my own version",
    });

    await user.click(
      within(row).getByRole("switch", { name: "Cursor — pdf-tools" })
    );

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
      within(await expandManagedSkillRow("pdf-tools")).getByRole("switch", {
        name: "Cursor — pdf-tools",
      })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't change pdf-tools in Cursor: the disk is full"
    );
    expect(
      within(await findManagedSkillRow("pdf-tools")).getByRole("switch", {
        name: "Cursor — pdf-tools",
      })
    ).toBeChecked();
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
      await screen.findByRole("button", {
        name: "Open folder for notes in Claude Code",
      })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't open the notes folder: no file manager is available"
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
      within(await expandManagedSkillRow("pdf-tools")).getByRole("button", {
        name: "Remove from Library — pdf-tools",
      })
    );
    const confirmation = screen.getByRole("alertdialog", {
      name: "Remove pdf-tools from your Library?",
    });
    expect(confirmation).toHaveAccessibleDescription(
      "Loadout will delete pdf-tools from your Library and remove its copy from Claude Code."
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
      within(await expandManagedSkillRow("pdf-tools")).getByRole("button", {
        name: "Remove from Library — pdf-tools",
      })
    );
    const confirmation = screen.getByRole("alertdialog", {
      name: "Remove pdf-tools from your Library?",
    });
    expect(confirmation).toHaveAccessibleDescription(
      "Loadout will delete pdf-tools from your Library and remove its copies from Claude Code and Cursor."
    );
    await user.click(
      within(confirmation).getByRole("button", { name: "Remove from Library" })
    );

    await expectToast("Removed pdf-tools from your Library.");
    expect(
      await screen.findByRole("heading", { name: "Your Library is empty" })
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Library" })).toHaveFocus();
    expect(screen.queryByRole("group", { name: "Library filters" })).toBeNull();
    expect(
      screen.queryByRole("listitem", { name: "pdf-tools" })
    ).not.toBeInTheDocument();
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
      within(await expandManagedSkillRow("pdf-tools")).getByRole("button", {
        name: "Remove from Library — pdf-tools",
      })
    );

    expect(
      screen.getByRole("alertdialog", {
        name: "Remove pdf-tools from your Library?",
      })
    ).toHaveAccessibleDescription(
      "Loadout will delete pdf-tools from your Library and remove its copy from Claude Code. Loadout isn't checking for copies in Cursor and will leave any files there untouched."
    );
  });

  it("explains that a parked Skill has no copies to remove", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());

    await user.click(
      within(await expandManagedSkillRow("pdf-tools")).getByRole("button", {
        name: "Remove from Library — pdf-tools",
      })
    );

    expect(
      screen.getByRole("alertdialog", {
        name: "Remove pdf-tools from your Library?",
      })
    ).toHaveAccessibleDescription(
      "Loadout will delete pdf-tools from your Library. It isn't active in any AI tool."
    );
  });
});

describe("Unmanaged Skills", () => {
  it("shows Skills in enabled Targets that Loadout didn't install, badged as Unmanaged, and leaves out folders that aren't Skills", async () => {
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
    await user.click(
      within(row).getByRole("button", {
        name: "Open folder for notes in Claude Code",
      })
    );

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
    ).getByRole("button", { name: "Remove notes from Claude Code" });

    await user.click(removeButton);
    const firstConfirmation = screen.getByRole("alertdialog", {
      name: "Remove notes from Claude Code?",
    });
    expect(firstConfirmation).toHaveAccessibleDescription(
      `This permanently deletes ${notes} from your computer. Loadout didn't install this Skill, so it can't put it back.`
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

    await expectToast("Removed the Unmanaged Skill notes from Claude Code.");
    await vi.waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Unmanaged Skills" })
      ).not.toBeInTheDocument()
    );
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
  });
});
