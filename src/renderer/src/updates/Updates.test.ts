import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreEngine } from "../../../core/api";
import {
  useCoreSandbox,
  type SandboxTargetId,
} from "../../../core/testing/core-sandbox";
import { filesIn, removePath } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  pdfToolsLocalChange,
  revisedPdfToolsFiles,
  skillMarkdown,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import {
  expectToast,
  openTool,
  showUpdates,
  tab,
} from "../testing/loadout-queries";
import { installWithMixedDrift } from "../testing/mixed-drift";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();
const revisedFiles = (name: string) => ({
  "SKILL.md": skillMarkdown(`name: ${name}\ndescription: Revised ${name}.`),
});

afterEach(() => {
  vi.useRealTimers();
});

async function openUpdates(engine: CoreEngine = sandbox.launchEngine()) {
  const user = userEvent.setup();
  const rendered = renderLoadout(engine);
  await showUpdates(user);
  await screen.findByRole("button", { name: "Check now" });
  return {
    user,
    ...rendered,
    click: async (name: string) =>
      user.click(await screen.findByRole("button", { name })),
  };
}

// Installs each Skill, then publishes and finds a newer version of it.
async function installOutdated(names: string[], targetIds: SandboxTargetId[]) {
  for (const name of names) {
    await sandbox.installSkill(
      `acme/${name}`,
      namedSkillFiles(name),
      targetIds
    );
    sandbox.github.publish(`acme/${name}`, { files: revisedFiles(name) });
  }
  const engine = sandbox.launchEngine();
  await engine.checkForUpdates();
  return engine;
}

function row(name: string) {
  return screen.getByRole("listitem", { name });
}

describe("new versions", () => {
  it("lists what is new, with what changed, and updates one at a time", async () => {
    await sandbox.enableTargets("cursor");
    const installed = await sandbox.installSkill(
      "acme/pdf-tools",
      pdfToolsFiles,
      ["cursor"]
    );
    const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
      files: revisedPdfToolsFiles,
    });
    const engine = await installOutdated(["slides"], []);
    const { user, click } = await openUpdates(engine);
    const pdf = within(row("pdf-tools"));
    expect(pdf.getByText("acme/pdf-tools")).toBeVisible();
    await user.click(
      pdf.getByRole("link", {
        name: "See what changed in pdf-tools (opens in browser)",
      })
    );
    await waitFor(() =>
      expect(sandbox.openedUrls).toEqual([
        `https://github.com/acme/pdf-tools/compare/${installed.source.commitSha}...${commitSha}`,
      ])
    );
    await click("Update pdf-tools");
    await expectToast("Updated pdf-tools.");
    await waitFor(() =>
      expect(screen.queryByRole("listitem", { name: "pdf-tools" })).toBeNull()
    );
    // The next Skill's row takes over from the one that went.
    expect(
      within(row("slides")).getByRole("button", { name: "Update slides" })
    ).toHaveFocus();
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      revisedPdfToolsFiles
    );
    await click("Update slides");
    expect(
      await screen.findByRole("heading", { name: "Everything is up to date" })
    ).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("updates everything at once, saying so aloud, and waits its turn", async () => {
    const engine = await installOutdated(["alpha", "beta"], []);
    const pending = gate();
    const updateSkills = vi.fn<typeof engine.updateSkills>(async (requests) => {
      await pending.waiting;
      return engine.updateSkills(requests);
    });
    const { user } = await openUpdates({ ...engine, updateSkills });
    const messages = observeAnnouncements();
    const all = screen.getByRole("button", { name: "Update all 2" });
    await user.click(all);
    const one = screen.getByRole("button", { name: "Update alpha" });
    for (const button of [all, one]) {
      expect(button).toHaveAttribute("aria-disabled", "true");
      await user.click(button);
    }
    expect(updateSkills).toHaveBeenCalledTimes(1);
    pending.release();
    await expectToast("Updated 2 Skills.");
    await waitFor(() => expect(all).not.toBeInTheDocument());
    expect(messages).toEqual(["Updating Skills…"]);
    expect(await engine.listLibrarySkills()).toMatchObject([
      { description: "Revised alpha." },
      { description: "Revised beta." },
    ]);
  });

  it("waits for a Skill's edits to be settled, asking about them in one place", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    const installed = await sandbox.installSkill(
      "acme/pdf-tools",
      pdfToolsFiles,
      ["claude-code", "cursor"]
    );
    const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
      files: revisedPdfToolsFiles,
    });
    const { cursor, claude } = await sandbox.modifyBothCopies("pdf-tools");
    const engine = await installOutdated(["slides"], []);
    const { user, click } = await openUpdates(engine);
    // Only what is ready to install is listed as a new version.
    expect(screen.queryByRole("listitem", { name: "pdf-tools" })).toBeNull();
    // With one of them, its own button is all there is to press.
    expect(screen.getAllByRole("button", { name: /^Update(?!s)/ })).toEqual([
      within(row("slides")).getByRole("button"),
    ]);
    const edited = within(row("pdf-tools was edited in 2 AI tools"));
    expect(
      edited.getByText(/^A new version is waiting for your decision\./)
    ).toBeVisible();
    await user.click(
      edited.getByRole("link", {
        name: "See what changed in pdf-tools (opens in browser)",
      })
    );
    await waitFor(() =>
      expect(sandbox.openedUrls).toEqual([
        `https://github.com/acme/pdf-tools/compare/${installed.source.commitSha}...${commitSha}`,
      ])
    );

    await click("Keep edits: pdf-tools in Cursor");
    await screen.findByRole("listitem", {
      name: "pdf-tools was edited in Claude Code",
    });
    expect(screen.queryByRole("listitem", { name: "pdf-tools" })).toBeNull();
    await click("Replace with Library version: pdf-tools");
    await click("Replace");
    await click("Update all 2");
    await expectToast("Updated 2 Skills.");
    expect(await filesIn(claude)).toEqual(revisedPdfToolsFiles);
    expect(await filesIn(cursor)).toEqual({ ...pdfToolsFiles, local: "mine" });
    // Kept edits are settled for good, so nothing asks about them again.
    expect(
      await screen.findByRole("heading", { name: "Everything is up to date" })
    ).toBeVisible();
  });

  it("doesn't hold up a new version for a deleted copy", async () => {
    await sandbox.enableTargets("cursor");
    const engine = await installOutdated(["alpha"], ["cursor"]);
    await removePath(sandbox.skillFolderIn("cursor", "alpha"));
    const { click } = await openUpdates(engine);
    expect(
      within(row("alpha was deleted from Cursor")).queryByText(/new version/)
    ).toBeNull();
    await click("Update alpha");
    await expectToast("Updated alpha.");
    expect(row("alpha was deleted from Cursor")).toBeVisible();
  });

  it("refuses to overwrite edits made since the page was read, then asks", async () => {
    await sandbox.enableTargets("cursor");
    const engine = await installOutdated(["alpha"], ["cursor"]);
    const { click } = await openUpdates(engine);
    const copy = await sandbox.seedTargetFolder("cursor", "alpha", {
      notes: "mine",
    });
    await click("Update alpha");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /^Loadout couldn't apply the update: /
    );
    expect(await filesIn(copy)).toEqual({
      ...namedSkillFiles("alpha"),
      notes: "mine",
    });
    expect(row("alpha was edited in Cursor")).toBeVisible();
    await click("Replace with Library version: alpha");
    await click("Replace");
    await click("Update alpha");
    await expectToast("Updated alpha.");
    expect(await filesIn(copy)).toEqual(revisedFiles("alpha"));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("copies changed outside Loadout", () => {
  it("settles an edited and a deleted copy with one answer each", async () => {
    await installWithMixedDrift(sandbox);
    const { user, click } = await openUpdates();
    const edited = within(row("pdf-tools was edited in Cursor"));
    expect(
      edited.getByText("Keep the edits and Loadout stops updating that copy.")
    ).toBeVisible();
    const deleted = within(row("pdf-tools was deleted from Claude Code"));
    expect(deleted.getByText("It’s still in your Library.")).toBeVisible();
    await user.click(
      deleted.getByRole("button", { name: "Put it back: pdf-tools" })
    );
    await expectToast("Put pdf-tools back in Claude Code.");
    await waitFor(() =>
      expect(screen.queryByText(/was deleted from/)).toBeNull()
    );
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(pdfToolsFiles);

    await click("Keep edits: pdf-tools");
    await expectToast(
      "Kept the edits to pdf-tools in Cursor. Loadout no longer updates that copy."
    );
    expect(
      await screen.findByRole("heading", { name: "Nothing needs a decision" })
    ).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      { ...pdfToolsFiles, ...pdfToolsLocalChange }
    );
  });

  it("asks before replacing edits, returning to the button on Cancel", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    const copy = await sandbox.seedTargetFolder(
      "cursor",
      "pdf-tools",
      pdfToolsLocalChange
    );
    const { user, click } = await openUpdates();
    const replace = screen.getByRole("button", {
      name: "Replace with Library version: pdf-tools",
    });
    await user.click(replace);
    const title = { name: "Replace pdf-tools in Cursor?" };
    expect(await screen.findByRole("alertdialog", title)).toBeVisible();
    await user.keyboard("{Escape}");
    expect(replace).toHaveFocus();
    await user.click(replace);
    await click("Replace");
    await expectToast(
      "Replaced pdf-tools in Cursor with the version in your Library."
    );
    expect(await filesIn(copy)).toEqual(pdfToolsFiles);
  });

  it("puts a copy back without stealing focus from another screen", async () => {
    await installWithMixedDrift(sandbox);
    const engine = sandbox.launchEngine();
    const pending = gate();
    const { user } = await openUpdates({
      ...engine,
      async restoreTargetCopy(request) {
        await pending.waiting;
        return engine.restoreTargetCopy(request);
      },
    });
    const back = screen.getByRole("button", { name: "Put it back: pdf-tools" });
    await user.click(back);
    expect(back).toHaveAttribute("aria-disabled", "true");
    expect(back).toHaveFocus();
    await user.click(tab("Settings"));
    pending.release();
    await expectToast("Put pdf-tools back in Claude Code.");
    await waitFor(() => expect(back).not.toBeInTheDocument());
    expect(tab("Settings")).toHaveFocus();
  });

  it("leaves a deleted copy on if it turns out to have been edited", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    await removePath(sandbox.skillFolderIn("cursor", "pdf-tools"));
    const { click } = await openUpdates();
    const own = { "SKILL.md": "my own version" };
    const copy = await sandbox.seedTargetFolder("cursor", "pdf-tools", own);
    await click("Leave it off: pdf-tools");
    await expectToast(
      "pdf-tools is still on in Cursor because it was edited there."
    );
    expect(
      await screen.findByRole("listitem", {
        name: "pdf-tools was edited in Cursor",
      })
    ).toBeVisible();
    expect(await filesIn(copy)).toEqual(own);
  });

  it("offers one answer for every AI tool or one each", async () => {
    const targets = ["claude-code", "cursor", "codex"] as const;
    await sandbox.enableTargets(...targets);
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [...targets]);
    for (const target of targets)
      await removePath(sandbox.skillFolderIn(target, "pdf-tools"));
    const { user, click } = await openUpdates();
    const item = within(row("pdf-tools was deleted from 3 AI tools"));
    await user.click(
      item.getByRole("button", { name: "Leave off: pdf-tools in Cursor" })
    );
    await expectToast("Turned off pdf-tools in Cursor.");
    await screen.findByRole("listitem", {
      name: "pdf-tools was deleted from 2 AI tools",
    });
    await click("Put all 2 back: pdf-tools");
    await expectToast("Put pdf-tools back in Claude Code and OpenAI Codex.");
    expect(await filesIn(sandbox.skillFolderIn("codex", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
  });

  it("explains a change that couldn't be made, on this screen only", async () => {
    await installWithMixedDrift(sandbox);
    const { user, click } = await openUpdates({
      ...sandbox.launchEngine(),
      restoreTargetCopy: () => Promise.reject(new Error("the disk is full")),
    });
    await click("Put it back: pdf-tools");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't restore pdf-tools in Claude Code: the disk is full"
    );
    await openTool(user, "All Skills");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("when there is nothing to decide", () => {
  it("says how often Loadout checks, following Settings", async () => {
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    const { user } = await openUpdates();
    expect(
      await screen.findByText(
        "Loadout checks every day and lists anything new here."
      )
    ).toBeVisible();
    expect(screen.getByText("Not checked yet")).toBeVisible();
    // Nothing is known about new versions until a check has finished.
    expect(
      screen.getByRole("heading", { name: "Nothing needs a decision" })
    ).toBeVisible();
    await user.click(tab("Settings"));
    const frequency = await screen.findByRole("combobox", {
      name: "Check for new versions",
    });
    await user.selectOptions(frequency, "Only when I ask");
    await waitFor(() =>
      expect(frequency).toHaveDisplayValue("Only when I ask")
    );
    await showUpdates(user);
    expect(
      await screen.findByText("Loadout only checks when you ask.")
    ).toBeVisible();
  });

  it("has nothing to check in an empty Library", async () => {
    await sandbox.enableTargets("cursor");
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await showUpdates(user);
    expect(
      await screen.findByRole("heading", { name: "No Skills to check yet" })
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Check now" })).toBeDisabled();
  });

  it("says why it couldn't check a Skill until it can", async () => {
    await sandbox.installSkill(
      "acme/pdf-tools",
      { "stable/SKILL.md": pdfToolsFiles["SKILL.md"] },
      []
    );
    sandbox.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    let now = Date.now();
    const { click } = await openUpdates(
      sandbox.launchEngine(undefined, () => now)
    );
    await click("Check now");
    expect(
      await screen.findByRole("heading", { name: "Couldn’t check" })
    ).toBeVisible();
    expect(row("pdf-tools")).toHaveTextContent(/no folder at stable/);
    expect(
      screen.queryByRole("heading", { name: "Everything is up to date" })
    ).toBeNull();
    sandbox.github.publish("acme/pdf-tools", {
      files: { "stable/SKILL.md": pdfToolsFiles["SKILL.md"] },
    });
    now += 60_000;
    vi.useFakeTimers({ toFake: ["Date"], now });
    window.dispatchEvent(new Event("focus"));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Check now" })
      ).not.toHaveAttribute("aria-disabled")
    );
    await click("Check now");
    expect(
      await screen.findByRole("heading", { name: "Everything is up to date" })
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Couldn’t check" })
    ).toBeNull();
  });
});
