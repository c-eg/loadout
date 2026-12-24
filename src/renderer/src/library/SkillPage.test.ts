import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import type { CoreEngine } from "../../../core/api";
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
  openSkill,
  tab,
  waitForSwitch,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();
const editedFiles = { ...pdfToolsFiles, ...pdfToolsLocalChange };
const ownFiles = { "SKILL.md": "my own version" };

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
  for (const id of ["claude-code", "cursor"] as const)
    await sandbox.seedTargetFolder(id, "notes", slidesFiles);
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

async function answer(user: UserEvent, title: string, name: string) {
  const dialog = await screen.findByRole("alertdialog", { name: title });
  await user.click(within(dialog).getByRole("button", { name }));
}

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
    expect(cursor).toHaveAccessibleDescription("Has its own");
    expect(page.getByRole("button", { name: "All off" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    const messages = observeAnnouncements();
    await user.click(page.getByRole("button", { name: "All on" }));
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
    await user.click(page.getByRole("button", { name: "All off" }));
    await expectToast(
      "pdf-tools is still on in Cursor because it was edited there."
    );
    await waitForSwitch("Claude Code", "off");
    expect(page.getByRole("switch", { name: "Cursor" })).toBeChecked();
    expect(await cursorFiles()).toEqual(editedFiles);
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
    "says it isn't checking a copy left in an AI tool that is %s",
    async (state) => {
      await sandbox.enableTargets("claude-code", "cursor");
      await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
      if (state === "disabled")
        await sandbox.launchEngine().setTargetEnabled("cursor", false);
      if (state === "undetected") await sandbox.hideAiTool("cursor");
      const { within: page } = await openPdfTools(
        state === "paused"
          ? sandbox.launchEngineWithOpenCodeClash("cursor")
          : sandbox.launchEngine()
      );
      expect(
        page.getByText("Loadout isn’t checking the copy in Cursor.")
      ).toBeVisible();
      expect(page.queryByRole("switch", { name: "Cursor" })).toBeNull();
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
    await answer(user, "pdf-tools was edited in Cursor", "Keep the edits");
    await expectToast(
      "Updated pdf-tools. Loadout no longer updates the copy in Cursor."
    );
    expect(await cursorFiles()).toEqual(editedFiles);
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(revisedPdfToolsFiles);
  });
});

describe("a copy edited outside Loadout", () => {
  const resolveCursor = "Resolve… pdf-tools in Cursor";
  const edited = "pdf-tools was edited in Cursor";

  it("shows up when Loadout regains focus, unless only the OS added files", async () => {
    await installInClaudeAndCursor();
    await sandbox.seedTargetFolder("claude-code", "pdf-tools", {
      ".DS_Store": "Finder view settings",
      "reference/Thumbs.db": "Explorer thumbnails",
    });
    const { within: page } = await openPdfTools();
    expect(page.queryByText(/outside Loadout/)).toBeNull();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    await fireEvent.focus(window);
    expect(
      await page.findByRole("button", { name: resolveCursor })
    ).toBeVisible();
    expect(
      page.getByRole("switch", { name: "Cursor" })
    ).toHaveAccessibleDescription("Edited outside Loadout");
    expect(
      page.getByRole("switch", { name: "Claude Code" })
    ).not.toHaveAccessibleDescription();
  });

  it("keeps the edits and hands the copy over", async () => {
    await installInClaudeAndCursor();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    const { user, within: page } = await openPdfTools();
    const resolve = page.getByRole("button", { name: resolveCursor });
    await user.click(resolve);
    expect(
      await screen.findByRole("alertdialog", { name: edited })
    ).toHaveAccessibleDescription(
      "Keep the edits and Cursor goes on using them. Loadout stops managing that copy. Or go back to the version in your Library, which deletes the edits for good."
    );
    await answer(user, edited, "Cancel");
    expect(resolve).toHaveFocus();
    await user.click(resolve);
    await answer(user, edited, "Keep the edits");
    await expectToast(
      "Kept the edits to pdf-tools in Cursor. Loadout no longer updates that copy."
    );
    await waitForSwitch("Cursor", "off");
    expect(
      page.getByRole("switch", { name: "Cursor" })
    ).toHaveAccessibleDescription("Has its own");
    expect(resolve).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(await cursorFiles()).toEqual(editedFiles);
  });

  it("asks again about newer edits, however often there are more", async () => {
    await installInClaudeAndCursor();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    const engine = sandbox.launchEngine();
    const pending = gate();
    const getLibraryOverview = vi.fn<typeof engine.getLibraryOverview>(
      engine.getLibraryOverview
    );
    const { user, within: page } = await openPdfTools({
      ...engine,
      getLibraryOverview,
      async restoreTargetCopy(request) {
        await pending.waiting;
        return engine.restoreTargetCopy(request);
      },
    });
    const write = (notes: string) =>
      sandbox.seedTargetFolder("cursor", "pdf-tools", { "later.md": notes });
    const askedAgain = () =>
      vi.waitFor(() =>
        expect(
          screen.getByRole("alertdialog", { name: edited })
        ).toHaveAccessibleDescription(
          /^The files have changed since you were asked\. /
        )
      );
    await user.click(page.getByRole("button", { name: resolveCursor }));
    await answer(user, edited, "Use the Library version");
    await user.click(tab("Settings"));
    await write("while it was busy");
    pending.release();
    const manage = screen.getByRole("switch", {
      name: "Manage Skills for Cursor",
    });
    await vi.waitFor(() => expect(manage).not.toHaveAttribute("aria-disabled"));
    // More edits while the question waits, which the window notices.
    await write("while it waited");
    getLibraryOverview.mockClear();
    await fireEvent.focus(window);
    await vi.waitFor(() => expect(getLibraryOverview).toHaveResolved());
    await user.click(tab("Library"));
    await askedAgain();
    await answer(user, edited, "Use the Library version");
    await askedAgain();
    expect(await cursorFiles()).toEqual({
      ...editedFiles,
      "later.md": "while it waited",
    });
    await answer(user, edited, "Use the Library version");
    await expectToast(
      "Replaced pdf-tools in Cursor with the version in your Library."
    );
    expect(await cursorFiles()).toEqual(pdfToolsFiles);
  });

  it("resolves each AI tool's copy on its own", async () => {
    await installInClaudeAndCursor();
    const { claude } = await sandbox.modifyBothCopies("pdf-tools");
    const { user, within: page } = await openPdfTools();
    await user.click(page.getByRole("button", { name: resolveCursor }));
    await answer(user, edited, "Use the Library version");
    await expectToast(
      "Replaced pdf-tools in Cursor with the version in your Library."
    );
    await vi.waitFor(() =>
      expect(page.queryByRole("button", { name: resolveCursor })).toBeNull()
    );
    expect(page.getByRole("switch", { name: "Cursor" })).toBeChecked();
    expect(await cursorFiles()).toEqual(pdfToolsFiles);
    expect(
      page.getByRole("button", { name: "Resolve… pdf-tools in Claude Code" })
    ).toBeVisible();
    expect(await filesIn(claude)).toMatchObject({ local: "also mine" });
  });

  it("doesn't take focus from another screen once it is resolved", async () => {
    await installInClaudeAndCursor();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    const engine = sandbox.launchEngine();
    const pending = gate();
    const { user, within: page } = await openPdfTools({
      ...engine,
      async restoreTargetCopy(request) {
        await pending.waiting;
        return engine.restoreTargetCopy(request);
      },
    });
    const resolve = page.getByRole("button", { name: resolveCursor });
    await user.click(resolve);
    await answer(user, edited, "Use the Library version");
    expect(resolve).toHaveAttribute("aria-disabled", "true");
    await user.click(tab("Settings"));
    pending.release();
    await expectToast(
      "Replaced pdf-tools in Cursor with the version in your Library."
    );
    await vi.waitFor(() => expect(resolve).not.toBeInTheDocument());
    expect(tab("Settings")).toHaveFocus();
  });

  it("warns before its switch deletes edits made since the page opened", async () => {
    await installInClaudeAndCursor();
    const { user, within: page } = await openPdfTools();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    const cursor = page.getByRole("switch", { name: "Cursor" });
    const title = "Turn off pdf-tools in Cursor?";
    await user.click(cursor);
    expect(
      await screen.findByRole("alertdialog", { name: title })
    ).toHaveAccessibleDescription(
      "That copy was edited outside Loadout. Turning it off deletes it and the edits for good."
    );
    await answer(user, title, "Cancel");
    expect(cursor).toBeChecked();
    expect(cursor).toHaveFocus();
    expect(await cursorFiles()).toEqual(editedFiles);
  });

  it("deletes the edits when the user agrees to", async () => {
    await installInClaudeAndCursor();
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
    const { user, within: page } = await openPdfTools();
    await user.click(page.getByRole("switch", { name: "Cursor" }));
    await answer(user, "Turn off pdf-tools in Cursor?", "Delete and turn off");
    await waitForSwitch("Cursor", "off");
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
  });
});

async function expectAskedAgain(title: string) {
  await vi.waitFor(() =>
    expect(
      screen.getByRole("alertdialog", { name: title })
    ).toHaveAccessibleDescription(
      /^The files have changed since you were asked\. /
    )
  );
}

describe("an answer about files that have changed since", () => {
  const later = { "later.md": "written since" };
  it.each([
    {
      ask: "Resolve… pdf-tools in Cursor",
      role: "button",
      title: "pdf-tools was edited in Cursor",
      agree: "Use the Library version",
      done: () =>
        expectToast(
          "Replaced pdf-tools in Cursor with the version in your Library."
        ),
      left: { "pdf-tools": pdfToolsFiles },
    },
    {
      ask: "Cursor",
      role: "switch",
      title: "Turn off pdf-tools in Cursor?",
      agree: "Delete and turn off",
      done: () => waitForSwitch("Cursor", "off"),
      left: {},
    },
  ])(
    "keeps the newer edits and asks again after “$agree”",
    async ({ ask, role, title, agree, done, left }) => {
      await installInClaudeAndCursor();
      await sandbox.seedTargetFolder(
        "cursor",
        "pdf-tools",
        pdfToolsLocalChange
      );
      const { user, within: page } = await openPdfTools();
      await user.click(page.getByRole(role, { name: ask }));
      await screen.findByRole("alertdialog", { name: title });
      await sandbox.seedTargetFolder("cursor", "pdf-tools", later);
      await answer(user, title, agree);

      await expectAskedAgain(title);
      expect(await cursorFiles()).toEqual({ ...editedFiles, ...later });

      await answer(user, title, agree);
      await done();
      const skillsFolder = sandbox.skillsFolderOf("cursor");
      expect(
        Object.fromEntries(
          await Promise.all(
            (await readdir(skillsFolder)).map(async (name) => [
              name,
              await filesIn(join(skillsFolder, name)),
            ])
          )
        )
      ).toEqual(left);
    }
  );

  it("keeps the newer files of a Skill added outside Loadout and asks again", async () => {
    const { user, page } = await openNotes();
    const title = "Delete notes from Cursor?";
    await user.click(
      within(page).getByRole("button", { name: "Delete… notes from Cursor" })
    );
    await screen.findByRole("alertdialog", { name: title });
    const notes = await sandbox.seedTargetFolder("cursor", "notes", later);
    await answer(user, title, "Delete");
    await expectAskedAgain(title);
    expect(await filesIn(notes)).toEqual({ ...slidesFiles, ...later });
    await answer(user, title, "Delete");
    await expectToast("Deleted notes from Cursor.");
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);
  });

  it("won't remove a Skill that is now on somewhere else too", async () => {
    await installInClaudeAndCursor();
    await sandbox.launchEngine().setTargetEnabled("cursor", false);
    const { user, page } = await openPdfTools();
    const title = "Remove pdf-tools from your Library?";
    await user.click(
      within(page).getByRole("button", { name: /^Remove from Library/ })
    );
    await screen.findByRole("alertdialog", { name: title });
    await sandbox.launchEngine().setTargetEnabled("cursor", true);
    await answer(user, title, "Remove from Library");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't remove pdf-tools from your Library: That would now delete its copy in Cursor too."
    );
    expect(await cursorFiles()).toEqual(pdfToolsFiles);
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
    for (const id of ["claude-code", "cursor"] as const)
      await removePath(sandbox.skillFolderIn(id, "pdf-tools"));
    const { user, within: page } = await openPdfTools();
    await user.click(page.getByRole("button", { name: "All on" }));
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
      "Loadout also deletes its copy in Claude Code. The edited copy in Cursor stays where it is. Loadout isn’t checking GitHub Copilot, so any files there stay too."
    );
    await answer(user, title, "Remove from Library");
    await expectToast(
      "Removed pdf-tools from your Library. The edited copy in Cursor stays where it is."
    );
    expect(
      await screen.findByRole("region", { name: "Added outside Loadout" })
    ).toHaveTextContent("Cursor");
    expect(await cursorFiles()).toEqual(editedFiles);
  });

  it("says when no AI tool is using it, then shows an empty Library", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const { user, page } = await openPdfTools();
    await user.click(within(page).getByRole("button", { name: remove }));
    expect(
      await screen.findByRole("alertdialog", { name: title })
    ).toHaveAccessibleDescription(
      "No AI tool is using a copy Loadout would delete."
    );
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
      "Removed pdf-tools from your Library. The edited copy in Cursor stays where it is."
    );
    await screen.findByRole("heading", { name: "Your Library is empty" });
    expect(
      screen.queryByRole("region", { name: "Added outside Loadout" })
    ).toBeNull();
    expect(await readdir(folder)).toEqual(["reference"]);
  });
});

describe("a Skill added outside Loadout", () => {
  it("shows each folder and opens it", async () => {
    const engine = sandbox.launchEngine();
    const { user, page } = await openNotes({
      ...engine,
      openUnmanagedSkillFolder: vi
        .fn<typeof engine.openUnmanagedSkillFolder>(
          engine.openUnmanagedSkillFolder
        )
        .mockRejectedValueOnce(new Error("no file manager is available")),
    });
    const folder = sandbox.skillFolderIn("cursor", "notes");
    expect(within(page).getByText("Build slide decks.")).toBeVisible();
    expect(
      within(page).getByRole("listitem", { name: "Cursor" })
    ).toHaveTextContent(folder);
    const open = within(page).getByRole("button", {
      name: "Open folder for notes in Cursor",
    });
    await user.click(open);
    await expectToast(
      "Loadout couldn't open the notes folder: no file manager is available"
    );
    await user.click(open);
    await vi.waitFor(() => expect(sandbox.openedFolders).toEqual([folder]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("deletes one folder at a time, only after asking", async () => {
    const { user, page } = await openNotes();
    const remove = (name: string) =>
      within(page).getByRole("button", { name: `Delete… notes from ${name}` });
    const title = "Delete notes from Cursor?";
    const trigger = remove("Cursor");
    await user.click(trigger);
    expect(
      await screen.findByRole("alertdialog", { name: title })
    ).toHaveAccessibleDescription(
      `This deletes ${sandbox.skillFolderIn("cursor", "notes")} from your computer for good. Loadout didn’t add this Skill, so it can’t put it back.`
    );
    await answer(user, title, "Cancel");
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    await answer(user, title, "Delete");
    await expectToast("Deleted notes from Cursor.");
    await vi.waitFor(() => expect(trigger).not.toBeInTheDocument());
    // The row that is left takes over from the one that went.
    expect(
      within(page).getByRole("button", {
        name: "Open folder for notes in Claude Code",
      })
    ).toHaveFocus();
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([]);

    await user.click(remove("Claude Code"));
    await answer(user, "Delete notes from Claude Code?", "Delete");
    await vi.waitFor(() => expect(page).not.toBeInTheDocument());
    expect(await findSkillRow("pdf-tools")).toBeVisible();
    expect(
      screen.queryByRole("region", { name: "Added outside Loadout" })
    ).toBeNull();
  });
});
