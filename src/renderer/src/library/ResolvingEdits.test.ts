import userEvent, { type UserEvent } from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import type { CoreEngine } from "../../../core/api";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { pdfToolsFiles } from "../../../core/testing/skill-fixtures";
import { expectToast, findSkillRow } from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";
import { chooseFilter, findShown } from "../testing/skill-filter";

const sandbox = useCoreSandbox();
const tools = ["claude-code", "codex", "cursor"] as const;
const mine = { ...pdfToolsFiles, local: "mine" };

function filesInTool(id: (typeof tools)[number]) {
  return filesIn(sandbox.skillFolderIn(id, "pdf-tools"));
}

// The one Skill in the Library, modified in every AI tool.
async function openModified(change?: (engine: CoreEngine) => CoreEngine) {
  await sandbox.enableTargets(...tools);
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, [...tools]);
  for (const id of tools)
    await sandbox.seedTargetFolder(id, "pdf-tools", { local: "mine" });
  const engine = sandbox.launchEngine();
  renderLoadout(change?.(engine) ?? engine);
  const user = userEvent.setup();
  expect(await findSkillRow("pdf-tools")).toHaveTextContent(
    "Modified in 3 tools"
  );
  await chooseFilter(user, "Modified 1");
  return user;
}

function findQuestion(count = 3) {
  return screen.findByRole("dialog", {
    name: `pdf-tools was modified in ${count} AI tools`,
  });
}

async function ask(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Resolve… pdf-tools" }));
  const dialog = within(await findQuestion());
  return {
    dialog,
    click: (name: string) => user.click(dialog.getByRole("button", { name })),
    choose: (tool: string, answer: "Keep it" | "Replace it") =>
      user.click(
        within(
          dialog.getByRole("radiogroup", { name: `Modified copy in ${tool}` })
        ).getByRole("radio", { name: answer })
      ),
  };
}

describe("resolving a Skill's modified copies in several AI tools together", () => {
  it("has an answer for each, with none chosen for the user", async () => {
    const user = await openModified();
    const { dialog, choose, click } = await ask(user);
    expect(dialog.queryByRole("radio", { checked: true })).toBeNull();
    expect(
      dialog.getByRole("button", { name: "Resolve all 3" })
    ).toBeDisabled();
    await choose("Claude Code", "Keep it");
    expect(
      dialog.getByRole("radiogroup", { name: "Modified copy in Claude Code" })
    ).toHaveAccessibleDescription("Loadout stops managing this copy");
    await choose("OpenAI Codex", "Replace it");
    await choose("Cursor", "Replace it");
    await click("Resolve all 3");
    await expectToast(
      "Kept the modified copy of pdf-tools in Claude Code. Loadout no longer updates that copy. Replaced pdf-tools in OpenAI Codex and Cursor with the version in your Library."
    );
    expect(await findShown("All 1")).toBeVisible();
    expect(await filesInTool("claude-code")).toEqual(mine);
    expect(await filesInTool("codex")).toEqual(pdfToolsFiles);
    expect(await filesInTool("cursor")).toEqual(pdfToolsFiles);
  });

  it("leaves the AI tools without an answer for later", async () => {
    const user = await openModified();
    const { choose, click } = await ask(user);
    await choose("Cursor", "Replace it");
    await click("Resolve 1 of 3");
    await expectToast(
      "Replaced pdf-tools in Cursor with the version in your Library."
    );
    await vi.waitFor(async () =>
      expect(await findSkillRow("pdf-tools")).toHaveTextContent(
        "Modified in Claude Code and OpenAI Codex"
      )
    );
    expect(await filesInTool("claude-code")).toEqual(mine);
    expect(await filesInTool("codex")).toEqual(mine);
  });

  it("answers for all of them at once, and changes nothing on Cancel", async () => {
    const user = await openModified();
    const first = await ask(user);
    await first.click("Replace all");
    await first.click("Cancel");
    const resolve = screen.getByRole("button", { name: "Resolve… pdf-tools" });
    expect(resolve).toHaveFocus();
    for (const id of tools) expect(await filesInTool(id)).toEqual(mine);

    const { dialog, click } = await ask(user);
    expect(dialog.queryByRole("radio", { checked: true })).toBeNull();
    await click("Keep all");
    await click("Resolve all 3");
    await expectToast(
      "Kept the modified copies of pdf-tools in Claude Code, OpenAI Codex, and Cursor. Loadout no longer updates those copies."
    );
    for (const id of tools) expect(await filesInTool(id)).toEqual(mine);
  });

  it("asks again about only the ones modified since", async () => {
    const user = await openModified();
    const { click } = await ask(user);
    await click("Replace all");
    for (const id of ["codex", "cursor"] as const)
      await sandbox.seedTargetFolder(id, "pdf-tools", { later: "more" });
    await click("Resolve all 3");
    await expectToast(
      "Replaced pdf-tools in Claude Code with the version in your Library."
    );
    const again = await findQuestion(2);
    expect(again).toHaveAccessibleDescription(
      "The files have changed since you were asked."
    );
    expect(within(again).queryByRole("radio", { checked: true })).toBeNull();
    expect(await filesInTool("claude-code")).toEqual(pdfToolsFiles);
    expect(await filesInTool("codex")).toEqual({ ...mine, later: "more" });

    for (const group of within(again).getAllByRole("radiogroup"))
      await user.click(
        within(group).getByRole("radio", { name: "Replace it" })
      );
    await user.click(
      within(again).getByRole("button", { name: "Resolve both" })
    );
    expect(await findShown("All 1")).toBeVisible();
    for (const id of tools)
      expect(await filesInTool(id)).toEqual(pdfToolsFiles);
  });

  it("says which one failed, and what was done before it", async () => {
    const user = await openModified((engine) => ({
      ...engine,
      async restoreTargetCopy(request) {
        if (request.targetId === "codex") throw new Error("the disk is full.");
        return engine.restoreTargetCopy(request);
      },
    }));
    const { click } = await ask(user);
    await click("Replace all");
    await click("Resolve all 3");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't replace pdf-tools in OpenAI Codex: the disk is full."
    );
    await expectToast(
      "Replaced pdf-tools in Claude Code with the version in your Library."
    );
    expect(await findSkillRow("pdf-tools")).toHaveTextContent(
      "Modified in OpenAI Codex and Cursor"
    );
  });
});
