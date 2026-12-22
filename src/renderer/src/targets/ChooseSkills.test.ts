import { readdir } from "node:fs/promises";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import {
  namedSkillFiles,
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import { expectToast, findManagedSkillRow } from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();

// Three Skills from three repositories, active in Claude Code only.
async function installSkillsInClaude() {
  await sandbox.enableTargets("claude-code", "cursor");
  await sandbox.installSkill("acme/tools", pdfToolsFiles, ["claude-code"]);
  await sandbox.installSkill("studio/slides", slidesFiles, ["claude-code"]);
  await sandbox.installSkill("studio/charts", namedSkillFiles("charts"), [
    "claude-code",
  ]);
}

async function openAiTools(bridge = sandbox.launchEngine()) {
  const user = userEvent.setup();
  const rendered = renderLoadout(bridge);
  await user.click(screen.getByRole("button", { name: "AI Tools" }));
  const cursor = await screen.findByRole("listitem", { name: "Cursor" });
  return { user, cursor, ...rendered };
}

async function openQuestion(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    screen.getByRole("button", { name: "Choose Skills for Cursor" })
  );
  return screen.findByRole("alertdialog", {
    name: "Which Skills should Cursor get?",
  });
}

describe("Choosing which Skills an AI tool gets", () => {
  it("starts with nothing chosen, then turns on every Skill in the Library", async () => {
    await installSkillsInClaude();
    const { user, cursor } = await openAiTools();
    expect(within(cursor).getByText("0 of 3 Managed Skills")).toBeVisible();

    const dialog = within(await openQuestion(user));

    expect(dialog.queryByRole("radio", { checked: true })).toBeNull();
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(dialog.getByText("Choose one to continue.")).toBeVisible();
    await user.click(dialog.getByRole("radio", { name: "Every Skill" }));
    await user.click(dialog.getByRole("button", { name: "Turn on 3 Skills" }));

    await expectToast("Turned on 3 Skills in Cursor.");
    expect(within(cursor).getByText("3 Managed Skills")).toBeVisible();
    expect(
      within(cursor).getByText("New Skills turn on here too.")
    ).toBeVisible();
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "charts",
      "pdf-tools",
      "slides",
    ]);
  });

  it("turns on one repository and shows what the AI tool gets from now on", async () => {
    await installSkillsInClaude();
    const { user, cursor } = await openAiTools();
    const dialog = within(await openQuestion(user));
    await user.click(
      dialog.getByRole("radio", { name: "Everything from some repositories" })
    );

    expect(dialog.queryByRole("checkbox", { checked: true })).toBeNull();
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(dialog.getByText("Choose at least one repository.")).toBeVisible();
    const slides = dialog.getByRole("checkbox", {
      name: "studio/slides 1 Skill",
    });
    await user.click(
      dialog.getByRole("checkbox", { name: "studio/charts 1 Skill" })
    );
    await user.click(slides);
    expect(
      dialog.getByRole("button", { name: "Turn on 2 Skills" })
    ).toBeVisible();
    await user.click(slides);
    await user.click(dialog.getByRole("button", { name: "Turn on 1 Skill" }));

    await expectToast("Turned on charts in Cursor.");
    // Everything it was asked to have, so nothing looks left behind.
    expect(within(cursor).getByText("1 Managed Skill")).toBeVisible();
    expect(
      within(cursor).getByText(
        "New Skills from studio/charts turn on here too."
      )
    ).toBeVisible();
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual(["charts"]);
  });

  it("catches up with Skills added later, starting from the saved answer", async () => {
    await installSkillsInClaude();
    await sandbox
      .launchEngine()
      .chooseTargetSkills("cursor", { kind: "every" });
    await sandbox.installSkill("studio/notes", namedSkillFiles("notes"), [
      "claude-code",
    ]);
    const { user, cursor } = await openAiTools();
    expect(within(cursor).getByText("3 of 4 Managed Skills")).toBeVisible();

    const dialog = within(await openQuestion(user));

    expect(dialog.getByRole("radio", { name: "Every Skill" })).toBeChecked();
    await user.click(dialog.getByRole("button", { name: "Turn on 1 Skill" }));
    await expectToast("Turned on notes in Cursor.");
    expect(within(cursor).getByText("4 Managed Skills")).toBeVisible();
  });

  it("shows when an AI tool is behind on a repository it should have", async () => {
    await installSkillsInClaude();
    const engine = sandbox.launchEngine();
    await engine.chooseTargetSkills("cursor", {
      kind: "repositories",
      repositories: ["studio/charts", "studio/slides"],
    });
    await engine.setSkillActiveInTarget({
      skillName: "slides",
      targetId: "cursor",
      active: false,
    });

    const { cursor } = await openAiTools();

    expect(within(cursor).getByText("1 of 2 Managed Skills")).toBeVisible();
  });

  it("counts Skills that finish installing while the question is open", async () => {
    await installSkillsInClaude();
    const engine = sandbox.launchEngine();
    const { user } = await openAiTools(engine);
    const dialog = within(await openQuestion(user));
    await user.click(dialog.getByRole("radio", { name: "Every Skill" }));
    expect(
      dialog.getByRole("button", { name: "Turn on 3 Skills" })
    ).toBeVisible();

    await sandbox.installSkill("studio/notes", namedSkillFiles("notes"), []);
    await fireEvent.focus(window);

    await user.click(
      await dialog.findByRole("button", { name: "Turn on 4 Skills" })
    );
    await expectToast("Turned on 4 Skills in Cursor.");
  });

  it("only saves the answer when there is nothing to turn on", async () => {
    await installSkillsInClaude();
    const { user, cursor } = await openAiTools();
    const dialog = within(await openQuestion(user));
    await user.click(
      dialog.getByRole("radio", { name: "Only the Skills I pick" })
    );
    const messages = observeAnnouncements();
    await user.click(dialog.getByRole("button", { name: "Save" }));

    expect(
      await within(cursor).findByText(
        "New Skills stay off until you turn them on."
      )
    ).toBeVisible();
    await vi.waitFor(() =>
      expect(messages).toEqual(["Saved your choice for Cursor."])
    );
    expect(within(cursor).getByText("0 Managed Skills")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
  });

  it("asks about the AI tool's own Skills after turning on the rest", async () => {
    await installSkillsInClaude();
    const ownFiles = { "SKILL.md": "my own Skill" };
    await sandbox.seedTargetFolder("cursor", "pdf-tools", ownFiles);
    await sandbox.seedTargetFolder("cursor", "slides", ownFiles);
    const { user, cursor } = await openAiTools();
    const question = within(await openQuestion(user));
    await user.click(question.getByRole("radio", { name: "Every Skill" }));
    await user.click(
      question.getByRole("button", { name: "Turn on 3 Skills" })
    );

    const dialog = within(
      await screen.findByRole("alertdialog", {
        name: "Cursor already has its own versions of 2 Skills",
      })
    );
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "charts",
      "pdf-tools",
      "slides",
    ]);
    expect(dialog.queryByRole("checkbox", { checked: true })).toBeNull();
    expect(dialog.getByRole("button", { name: "Replace" })).toBeDisabled();
    await user.click(dialog.getByRole("checkbox", { name: "Replace all" }));
    await user.click(
      dialog.getByRole("checkbox", { name: "slides, replace in Cursor" })
    );
    await user.click(dialog.getByRole("button", { name: "Replace 1 folder" }));

    await expectToast("Turned on pdf-tools in Cursor.");
    await expectToast("Turned on charts in Cursor.");
    expect(within(cursor).getByText("2 of 3 Managed Skills")).toBeVisible();
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      pdfToolsFiles
    );
    expect(await filesIn(sandbox.skillFolderIn("cursor", "slides"))).toEqual(
      ownFiles
    );
  });

  it("keeps the AI tool's own Skill, updates the Library and explains a folder in the way", async () => {
    await installSkillsInClaude();
    const ownFiles = { "SKILL.md": "my own Skill" };
    await sandbox.seedTargetFolder("cursor", "pdf-tools", ownFiles);
    await sandbox.seedTargetFolder("cursor", "slides", { "notes.md": "mine" });
    const { user } = await openAiTools();
    const question = within(await openQuestion(user));
    await user.click(question.getByRole("radio", { name: "Every Skill" }));
    await user.click(
      question.getByRole("button", { name: "Turn on 3 Skills" })
    );
    const dialog = within(
      await screen.findByRole("alertdialog", {
        name: "Cursor already has its own pdf-tools",
      })
    );
    await user.click(dialog.getByRole("button", { name: "Keep it" }));

    await expectToast(
      "Turned on charts in Cursor. Cursor already has a folder named slides that isn't a Skill, and Loadout won't overwrite it. Move or rename that folder, then try again."
    );
    expect(
      screen.getByRole("button", { name: "Choose Skills for Cursor" })
    ).toHaveFocus();
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      ownFiles
    );
    await user.click(screen.getByRole("button", { name: "Library" }));
    const charts = await findManagedSkillRow("charts");
    await vi.waitFor(() =>
      expect(within(charts).getByText("2/2 AI tools")).toBeVisible()
    );
  });

  it("explains a failure and leaves the AI tool as it was", async () => {
    await installSkillsInClaude();
    const { user, cursor } = await openAiTools({
      ...sandbox.launchEngine(),
      chooseTargetSkills: () => Promise.reject(new Error("the disk is full")),
    });
    const dialog = within(await openQuestion(user));
    await user.click(dialog.getByRole("radio", { name: "Every Skill" }));
    await user.click(dialog.getByRole("button", { name: "Turn on 3 Skills" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't turn on Skills in Cursor: the disk is full"
    );
    expect(within(cursor).getByText("0 of 3 Managed Skills")).toBeVisible();
    expect(within(cursor).queryByText(/New Skills/)).toBeNull();
  });

  it("keeps focus inside the question before an answer and returns it on Escape", async () => {
    await installSkillsInClaude();
    const { user } = await openAiTools();
    const dialog = within(await openQuestion(user));
    const [first] = dialog.getAllByRole("radio");
    expect(first).toHaveFocus();

    await user.tab({ shift: true });
    expect(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await user.tab();
    expect(first).toHaveFocus();
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Choose Skills for Cursor" })
    ).toHaveFocus();
  });

  it("offers no question while the Library is empty or the AI tool is off", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installAiTool("claude-code");
    const { unmount } = await openAiTools();
    expect(
      screen.queryByRole("button", { name: /^Choose Skills for/ })
    ).toBeNull();
    unmount();

    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    await openAiTools();
    expect(
      screen.getAllByRole("button", { name: /^Choose Skills for/ })
    ).toHaveLength(1);
  });
});
