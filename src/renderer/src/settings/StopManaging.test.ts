import { readdir } from "node:fs/promises";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn, removePath } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import {
  expectToast,
  findAddButton,
  findSkills,
  tab,
  waitForSwitch,
} from "../testing/loadout-queries";
import { aiToolsSteps, manageClaude } from "../testing/ai-tools";

const sandbox = useCoreSandbox();
const { openAiTools } = aiToolsSteps(sandbox);

async function askToStop(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("switch", { name: manageClaude }));

  return screen.findByRole("alertdialog", {
    name: "Stop managing Claude Code?",
  });
}

describe("stopping Loadout from managing an AI tool", () => {
  it("doesn't ask when there is nothing to decide", async () => {
    await sandbox.enableTargets("claude-code");
    const { user } = await openAiTools();
    await user.click(screen.getByRole("switch", { name: manageClaude }));
    await waitForSwitch(manageClaude, "off");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("doesn't ask about copies that are already gone, or count them", async () => {
    await sandbox.enableTargets("claude-code");

    for (const name of ["alpha", "beta"]) {
      await sandbox.installSkill(`acme/${name}`, namedSkillFiles(name), [
        "claude-code",
      ]);
    }

    await removePath(sandbox.skillFolderIn("claude-code", "alpha"));
    const { user } = await openAiTools();
    const claude = screen.getByRole("switch", { name: manageClaude });
    await user.click(claude);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Loadout put 1 Skill in Claude Code.");
    await user.click(
      within(dialog).getByRole("button", { name: /^Delete it from/ })
    );
    await expectToast(
      "Loadout stopped managing Skills for Claude Code and deleted 1 Skill there."
    );
  });

  it("stops at once when every copy is already gone", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/alpha", namedSkillFiles("alpha"), [
      "claude-code",
    ]);
    await removePath(sandbox.skillFolderIn("claude-code", "alpha"));
    const { user } = await openAiTools();
    await user.click(screen.getByRole("switch", { name: manageClaude }));
    await waitForSwitch(manageClaude, "off");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks what happens to the Skills, starting on Cancel", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const { user } = await openAiTools();
    const dialog = await askToStop(user);
    const trigger = screen.getByRole("switch", {
      name: manageClaude,
      hidden: true,
    });
    expect(dialog).toHaveAccessibleDescription(
      "Loadout put 1 Skill in Claude Code. What should happen to it?"
    );
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    await user.tab();
    expect(
      within(dialog).getByRole("button", { name: /^Leave it in Claude Code/ })
    ).toHaveFocus();
    await user.tab({ shift: true });
    expect(cancel).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(trigger).toHaveFocus();
    expect(trigger).toBeChecked();
    expect(
      await filesIn(sandbox.skillFolderIn("claude-code", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("leaves the Skills in place, then catches them up when it's turned on again", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const skillsFolder = sandbox.skillsFolderOf("claude-code");
    const { user } = await openAiTools();
    const dialog = await askToStop(user);
    const messages = observeAnnouncements();
    await user.click(within(dialog).getByRole("button", { name: /^Leave it/ }));
    await waitForSwitch(manageClaude, "off");
    const manage = screen.getByRole("switch", { name: manageClaude });
    expect(manage).toHaveFocus();
    await vi.waitFor(() =>
      expect(messages).toEqual([
        "Loadout stopped managing Skills for Claude Code.",
      ])
    );
    const engine = sandbox.launchEngine();
    const { commitSha } = sandbox.github.publish("acme/pdf-tools", {
      files: { ...pdfToolsFiles, "new.md": "new" },
    });
    await engine.checkForUpdates();
    await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
    expect(await filesIn(join(skillsFolder, "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
    await user.click(manage);
    await waitForSwitch(manageClaude, "on");
    expect(await filesIn(join(skillsFolder, "pdf-tools"))).toEqual({
      ...pdfToolsFiles,
      "new.md": "new",
    });
  });

  it("deletes only the copies Loadout put there unchanged", async () => {
    await sandbox.enableTargets("claude-code");

    for (const name of ["alpha", "beta", "gamma"]) {
      await sandbox.installSkill(`acme/${name}`, namedSkillFiles(name), [
        "claude-code",
      ]);
    }

    for (const name of ["beta", "gamma"]) {
      await sandbox.seedTargetFolder("claude-code", name, { mine: "mine" });
    }

    await sandbox.seedTargetFolder("claude-code", "notes", slidesFiles);
    const { user } = await openAiTools();
    const dialog = await askToStop(user);
    expect(dialog).toHaveAccessibleDescription(
      "Loadout put 3 Skills in Claude Code. What should happen to them?"
    );
    await user.click(
      within(dialog).getByRole("button", {
        name: /^Delete them from Claude Code/,
      })
    );
    await expectToast(
      "Loadout stopped managing Skills for Claude Code and deleted 1 Skill there. beta and gamma were modified there, so Loadout left them in place."
    );
    await waitForSwitch(manageClaude, "off");
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["beta", "gamma", "notes"]);
    expect(
      (await readdir(join(sandbox.dataDir, "library"))).toSorted()
    ).toEqual(["alpha", "beta", "gamma"]);
  });

  it("explains a failed clean-up and lets the user leave the files instead", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const { user } = await openAiTools({
      ...sandbox.launchEngine(),
      removeManagedSkillsFromTarget: () =>
        Promise.reject(new Error("the folder is locked")),
    });
    let dialog = await askToStop(user);
    await user.click(
      within(dialog).getByRole("button", { name: /^Delete it/ })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't stop managing Skills for Claude Code: the folder is locked"
    );
    const manage = screen.getByRole("switch", { name: manageClaude });
    expect(manage).toHaveFocus();
    expect(manage).toBeChecked();
    dialog = await askToStop(user);
    await user.click(within(dialog).getByRole("button", { name: /^Leave it/ }));
    await waitForSwitch(manageClaude, "off");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("still asks when a Skill arrived after Settings opened", async () => {
    await sandbox.enableTargets("claude-code");
    const { user } = await openAiTools();
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const dialog = await askToStop(user);
    expect(dialog).toHaveAccessibleDescription(
      "Loadout put 1 Skill in Claude Code. What should happen to it?"
    );
    await user.keyboard("{Escape}");
    expect(screen.getByRole("switch", { name: manageClaude })).toBeChecked();
  });

  it("doesn't ask about Skills that are gone by the time it would", async () => {
    await sandbox.enableTargets("claude-code");
    const engine = sandbox.launchEngine();
    let gone = false;
    const { user } = await openAiTools({
      ...engine,
      async setTargetEnabled(...change) {
        const target = await engine.setTargetEnabled(...change);

        if (!gone) {
          await removePath(sandbox.skillFolderIn("claude-code", "pdf-tools"));
        }

        gone = true;

        return target;
      },
    });
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    await user.click(screen.getByRole("switch", { name: manageClaude }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't save your choice for Claude Code: Its Skills changed at the same time. Try again."
    );
    expect(gone).toBe(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await user.click(screen.getByRole("switch", { name: manageClaude }));
    await waitForSwitch(manageClaude, "off");
  });

  it("refuses to delete a Skill that arrived while it asked", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    const engine = sandbox.launchEngine();
    const arriving = gate();
    const { user } = await openAiTools({
      ...engine,
      async installSkills(requests) {
        await arriving.waiting;

        return engine.installSkills(requests);
      },
    });
    await user.click(tab("Library"));
    await findSkills(user, "acme/slides");
    await user.click(await screen.findByRole("checkbox", { name: /^slides/ }));
    await user.click(screen.getByRole("checkbox", { name: "Claude Code" }));
    await user.click(await findAddButton());
    await user.click(tab("Settings"));
    const dialog = await askToStop(user);
    arriving.release();
    // The Library behind the dialog has it now.
    await screen.findByRole("button", {
      name: /^All Skills.*2$/,
      hidden: true,
    });
    expect(dialog).toHaveAccessibleDescription(
      "Loadout put 1 Skill in Claude Code. What should happen to it?"
    );
    await user.click(
      within(dialog).getByRole("button", { name: /^Delete it/ })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The Skills in Claude Code changed while you were deciding."
    );
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["pdf-tools", "slides"]);
  });

  it("refuses to delete more than the user was told about", async () => {
    await sandbox.enableTargets("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [
      "claude-code",
    ]);
    const { user } = await openAiTools();
    let dialog = await askToStop(user);
    await sandbox.installSkill("acme/slides", slidesFiles, ["claude-code"]);
    await user.click(
      within(dialog).getByRole("button", { name: /^Delete it/ })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The Skills in Claude Code changed while you were deciding."
    );
    expect(
      (await readdir(sandbox.skillsFolderOf("claude-code"))).toSorted()
    ).toEqual(["pdf-tools", "slides"]);
    dialog = await askToStop(user);
    expect(dialog).toHaveAccessibleDescription(/put 2 Skills in/);
    await user.click(
      within(dialog).getByRole("button", { name: /^Delete them/ })
    );
    await expectToast(
      "Loadout stopped managing Skills for Claude Code and deleted 2 Skills there."
    );
    expect(await readdir(sandbox.skillsFolderOf("claude-code"))).toEqual([]);
  });

  it.each([
    ["a Windows notification", "updates", "Updates"],
    ["a tray shortcut", "library", "All Skills"],
  ] as const)(
    "waits for the answer before following %s",
    async (_, destination, name) => {
      await sandbox.enableTargets("claude-code");
      await sandbox.installSkill("acme/tools", pdfToolsFiles, ["claude-code"]);
      const { user, navigate } = await openAiTools();
      const dialog = await askToStop(user);
      navigate(destination);
      await new Promise((resolve) => setTimeout(resolve));
      expect(dialog).toBeVisible();
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await vi.waitFor(() =>
        expect(screen.getByRole("heading", { name })).toHaveFocus()
      );
    }
  );
});
