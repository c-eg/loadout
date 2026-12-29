import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn, removePath } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
  revisedPdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import {
  expectToast,
  findSkillRow,
  waitForSwitch,
} from "../testing/loadout-queries";
import { skillPageSteps, modifiedFiles, answer } from "../testing/skill-page";

const sandbox = useCoreSandbox();
const { openPdfTools, installInClaudeAndCursor, cursorFiles } =
  skillPageSteps(sandbox);

const ownFiles = { "SKILL.md": "my own version" };

describe("a Skill's own page", () => {
  it("says what it does and links to its Source", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const page = await openPdfTools({
      ...engine,
      openSkillSource: vi
        .fn<typeof engine.openSkillSource>(engine.openSkillSource)
        .mockRejectedValueOnce(new Error("No browser available.")),
    });
    expect(page.within.getByText("Fill in and merge PDF forms.")).toBeVisible();
    const link = page.within.getByRole("link", {
      name: "acme/pdf-tools on GitHub (opens in browser)",
    });
    expect(link).toHaveAttribute("href", "https://github.com/acme/pdf-tools");
    await page.user.click(link);
    await expectToast(
      "Loadout couldn't open pdf-tools on GitHub: No browser available."
    );
    expect(link).toHaveFocus();
    await page.user.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(sandbox.openedUrls).toEqual(["https://github.com/acme/pdf-tools"])
    );
    expect(screen.queryByRole("alert")).toBeNull();
    // Nothing to choose between without an AI tool.
    expect(
      page.within.queryByRole("heading", { name: "Use it in" })
    ).toBeNull();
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
    const page = await openPdfTools({
      ...sandbox.launchEngine(),
      getLibraryOverview: async () => ({
        skills: [skill],
        targets: [],
        unmanagedSkills: [],
      }),
    });
    expect(page.within.getByText(skill.source.repository)).toBeVisible();
    expect(page.within.queryByRole("link")).toBeNull();
  });

  it("turns the Skill on and off in one AI tool, keeping it in the Library", async () => {
    await installInClaudeAndCursor();
    const { user, within: page } = await openPdfTools();
    expect(page.getByRole("switch", { name: "Claude Code" })).toBeChecked();
    await user.click(page.getByRole("switch", { name: "Cursor" }));
    await waitForSwitch("Cursor", "off");
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    expect(await sandbox.launchEngine().listLibrarySkills()).toMatchObject([
      { name: "pdf-tools", activeTargets: [{ id: "claude-code" }] },
    ]);
    await user.click(page.getByRole("switch", { name: "Cursor" }));
    await waitForSwitch("Cursor", "on");
    expect(await cursorFiles()).toEqual(pdfToolsFiles);
  });

  it("turns it on everywhere at once, leaving an AI tool's own version alone", async () => {
    await sandbox.enableTargets("claude-code", "cursor", "codex");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    await sandbox.seedTargetFolder("cursor", "pdf-tools", ownFiles);
    const { user, within: page } = await openPdfTools();
    const cursor = page.getByRole("switch", { name: "Cursor" });
    expect(cursor).toHaveAccessibleDescription("Has its own version");
    expect(page.getByRole("button", { name: "Turn off all" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    const messages = observeAnnouncements();
    await user.click(page.getByRole("button", { name: "Turn on all" }));
    await expectToast(
      "Cursor already has its own pdf-tools, so Loadout left it alone."
    );
    await waitForSwitch("Claude Code", "on");
    expect(page.getByRole("switch", { name: "OpenAI Codex" })).toBeChecked();
    expect(cursor).not.toBeChecked();
    expect(messages).toEqual(["pdf-tools on in 2 AI tools."]);
    expect(await cursorFiles()).toEqual(ownFiles);
  });

  it("turns it off everywhere except where it was edited", async () => {
    await installInClaudeAndCursor();
    const { user, within: page } = await openPdfTools();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    await user.click(page.getByRole("button", { name: "Turn off all" }));
    await expectToast(
      "pdf-tools is still on in Cursor because it was modified there."
    );
    await waitForSwitch("Claude Code", "off");
    expect(page.getByRole("switch", { name: "Cursor" })).toBeChecked();
    expect(await cursorFiles()).toEqual(modifiedFiles);
  });

  it("says which AI tools can already use another one's copy", async () => {
    // Loadout doesn't manage GitHub Copilot, but it reads the same folder.
    await sandbox.enableTargets("codex", "cursor");
    await sandbox.installAiTool("github-copilot");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["codex"]);
    const { user, within: page } = await openPdfTools();
    expect(
      page.getByText(
        "Cursor and GitHub Copilot can already use OpenAI Codex’s copy."
      )
    ).toBeVisible();
    await user.click(page.getByRole("switch", { name: "Cursor" }));
    expect(
      await page.findByText(
        "GitHub Copilot can already use OpenAI Codex’s copy."
      )
    ).toBeVisible();
  });

  it.each(["disabled", "paused", "undetected"])(
    "leaves out an AI tool that is %s, even with a copy left there",
    async (state) => {
      await sandbox.enableTargets("claude-code", "cursor");
      await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);

      if (state === "disabled") {
        await sandbox.launchEngine().setTargetEnabled("cursor", false);
      }

      if (state === "undetected") {
        await sandbox.hideAiTool("cursor");
      }

      const { within: page } = await openPdfTools(
        state === "paused"
          ? sandbox.launchEngineWithOpenCodeClash("cursor")
          : sandbox.launchEngine()
      );
      expect(page.getByRole("switch", { name: "Claude Code" })).toBeVisible();
      expect(page.queryByText(/Cursor/)).toBeNull();
    }
  );

  it("asks before replacing an AI tool's own version, even one that just appeared", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const { user, within: page } = await openPdfTools();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", ownFiles);
    const cursor = page.getByRole("switch", { name: "Cursor" });
    const title = "Cursor already has its own pdf-tools";
    await user.click(cursor);
    await answer(user, title, "Keep it");
    expect(cursor).not.toBeChecked();
    expect(cursor).toHaveFocus();
    expect(await cursorFiles()).toEqual(ownFiles);
    await user.click(cursor);
    await answer(user, title, "Replace it");
    await waitForSwitch("Cursor", "on");
    expect(await cursorFiles()).toEqual(pdfToolsFiles);
  });

  it("explains a folder that isn't a Skill, without offering to replace it", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const notes = { "notes.md": "mine" };
    await sandbox.seedTargetFolder("cursor", "pdf-tools", notes);
    const { user, within: page } = await openPdfTools();
    await user.click(page.getByRole("switch", { name: "Cursor" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't change pdf-tools in Cursor: Cursor already has a folder named pdf-tools that isn't a Skill"
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await cursorFiles()).toEqual(notes);
  });

  it("leaves the switch as it was when a change can't be made", async () => {
    await installInClaudeAndCursor();
    const { user, within: page } = await openPdfTools({
      ...sandbox.launchEngine(),
      setSkillActiveInTarget: () =>
        Promise.reject(new Error("the disk is full")),
    });
    await user.click(page.getByRole("switch", { name: "Cursor" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't change pdf-tools in Cursor: the disk is full"
    );
    expect(page.getByRole("switch", { name: "Cursor" })).toBeChecked();
  });

  it("makes one change at a time, but still opens links meanwhile", async () => {
    await installInClaudeAndCursor();
    const engine = sandbox.launchEngine();
    const pending = gate();
    const { user, within: page } = await openPdfTools({
      ...engine,
      async setSkillActiveInTarget(change) {
        await pending.waiting;

        return engine.setSkillActiveInTarget(change);
      },
    });
    const cursor = page.getByRole("switch", { name: "Cursor" });
    await user.click(cursor);
    expect(cursor).toBeEnabled();
    expect(cursor).toHaveAttribute("aria-disabled", "true");
    expect(cursor).toHaveFocus();

    for (const control of [
      page.getByRole("switch", { name: "Claude Code" }),
      page.getByRole("button", { name: /^Remove from Library/ }),
    ]) {
      expect(control).toHaveAttribute("aria-disabled", "true");
      await user.click(control);
    }

    expect(screen.queryByRole("alertdialog")).toBeNull();
    await user.click(page.getByRole("link"));
    await vi.waitFor(() => expect(sandbox.openedUrls).toHaveLength(1));
    pending.release();
    await waitForSwitch("Cursor", "off");
    expect(page.getByRole("switch", { name: "Claude Code" })).toBeChecked();
  });

  it("offers a new version, with what changed", async () => {
    await installInClaudeAndCursor();
    sandbox.github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
    const engine = sandbox.launchEngine();
    await engine.checkForUpdates();
    const { user, within: page } = await openPdfTools(engine);
    await user.click(
      page.getByRole("link", {
        name: "See what changed in pdf-tools (opens in browser)",
      })
    );
    await vi.waitFor(() =>
      expect(sandbox.openedUrls[0]).toMatch(
        /^https:\/\/github\.com\/acme\/pdf-tools\/compare\//
      )
    );
    await user.click(page.getByRole("button", { name: "Update" }));
    await expectToast("Updated pdf-tools.");
    await vi.waitFor(() =>
      expect(page.queryByText(/There’s a new version/)).toBeNull()
    );
    expect(await cursorFiles()).toEqual(revisedPdfToolsFiles);
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("asks what to do with an edited copy when it is updated", async () => {
    await installInClaudeAndCursor();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    sandbox.github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
    const engine = sandbox.launchEngine();
    await engine.checkForUpdates();
    const { user, within: page } = await openPdfTools(engine);
    await user.click(page.getByRole("button", { name: "Update…" }));
    await answer(user, "pdf-tools was modified in Cursor", "Keep it");
    await expectToast(
      "Updated pdf-tools. Loadout no longer updates the copy in Cursor."
    );
    expect(await cursorFiles()).toEqual(modifiedFiles);
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(revisedPdfToolsFiles);
  });
});

describe("a copy deleted outside Loadout", () => {
  it("is simply off, and is put back by its switch", async () => {
    await installInClaudeAndCursor();
    await removePath(sandbox.skillFolderIn("cursor", "pdf-tools"));
    const { user, within: page } = await openPdfTools();
    const cursor = page.getByRole("switch", { name: "Cursor" });
    expect(cursor).not.toBeChecked();
    expect(cursor).not.toHaveAccessibleDescription();
    await user.click(cursor);
    await waitForSwitch("Cursor", "on");
    expect(await cursorFiles()).toEqual(pdfToolsFiles);
  });

  it("puts every copy back when it is turned on everywhere", async () => {
    await installInClaudeAndCursor();

    for (const id of ["claude-code", "cursor"] as const) {
      await removePath(sandbox.skillFolderIn(id, "pdf-tools"));
    }

    const { user, within: page } = await openPdfTools();
    await user.click(page.getByRole("button", { name: "Turn on all" }));
    await waitForSwitch("Claude Code", "on");
    expect(page.getByRole("switch", { name: "Cursor" })).toBeChecked();
    expect(await cursorFiles()).toEqual(pdfToolsFiles);
  });
});

describe("removing a Skill from the Library", () => {
  const title = "Remove pdf-tools from your Library?";
  const remove = /^Remove from Library/;

  it("goes back to the list once the user confirms", async () => {
    await installInClaudeAndCursor();
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    const { user, page } = await openPdfTools();
    const trigger = within(page).getByRole("button", { name: remove });
    await user.click(trigger);
    expect(
      await screen.findByRole("alertdialog", { name: title })
    ).toHaveAccessibleDescription(
      "Loadout also deletes its copies in Claude Code and Cursor."
    );
    await answer(user, title, "Cancel");
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    await answer(user, title, "Remove from Library");
    await expectToast("Removed pdf-tools from your Library.");
    expect(await findSkillRow("slides")).toBeVisible();
    expect(page).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
  });

  it("explains what stays behind", async () => {
    await sandbox.enableTargets("claude-code", "cursor", "github-copilot");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
      "cursor",
      "github-copilot",
    ]);
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    await sandbox.launchEngine().setTargetEnabled("github-copilot", false);
    const { user, page } = await openPdfTools();
    await user.click(within(page).getByRole("button", { name: remove }));
    expect(
      await screen.findByRole("alertdialog", { name: title })
    ).toHaveAccessibleDescription(
      "Loadout also deletes its copy in Claude Code. The modified copy in Cursor stays where it is. Loadout isn’t checking GitHub Copilot, so any files there stay."
    );
    await answer(user, title, "Remove from Library");
    await expectToast(
      "Removed pdf-tools from your Library. The modified copy in Cursor stays where it is."
    );
    expect(
      await screen.findByRole("region", { name: "Added outside Loadout" })
    ).toHaveTextContent("Cursor");
    expect(await cursorFiles()).toEqual(modifiedFiles);
  });

  it("only mentions the copies that stay when it deletes none", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    const { user, page } = await openPdfTools();
    await user.click(within(page).getByRole("button", { name: remove }));
    expect(
      await screen.findByRole("alertdialog", { name: title })
    ).toHaveAccessibleDescription(
      "The modified copy in Cursor stays where it is."
    );
  });

  it("says when no AI tool is using it, then shows an empty Library", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const { user, page } = await openPdfTools();
    await user.click(within(page).getByRole("button", { name: remove }));
    expect(
      await screen.findByRole("alertdialog", { name: title })
    ).toHaveAccessibleDescription("No AI tool is using it.");
    await answer(user, title, "Remove from Library");
    expect(
      await screen.findByRole("heading", { name: "Your Library is empty" })
    ).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("doesn't list an edited folder that is no longer a Skill", async () => {
    await installInClaudeAndCursor();
    const folder = sandbox.skillFolderIn("cursor", "pdf-tools");
    await rm(join(folder, "SKILL.md"));
    const { user, page } = await openPdfTools();
    await user.click(within(page).getByRole("button", { name: remove }));
    await answer(user, title, "Remove from Library");
    await expectToast(
      "Removed pdf-tools from your Library. The modified copy in Cursor stays where it is."
    );
    await screen.findByRole("heading", { name: "Your Library is empty" });
    expect(
      screen.queryByRole("region", { name: "Added outside Loadout" })
    ).toBeNull();
    expect(await readdir(folder)).toEqual(["reference"]);
  });
});
