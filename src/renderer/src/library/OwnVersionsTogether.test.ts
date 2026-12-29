import { screen, within } from "@testing-library/vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { observeAnnouncements } from "../testing/announcements";
import { expectToast } from "../testing/loadout-queries";
import { findFilter } from "../testing/skill-filter";
import {
  unmanagedFiles,
  toolPageSteps,
  undoInCursor,
} from "../testing/tool-page";

const sandbox = useCoreSandbox();
const {
  installCollection,
  installInClaude,
  installUnevenly,
  openCursor,
  skillsInCursor,
} = toolPageSteps(sandbox);

function findQuestion(count: string) {
  return screen.findByRole("region", {
    name: new RegExp(`its own version of ${count}`),
  });
}

function answer(skillName: string, name: "Keep it" | "Replace it") {
  return within(
    screen.getByRole("radiogroup", { name: `Cursor’s own ${skillName}` })
  ).getByRole("radio", { name });
}

describe("an AI tool's own versions in several repositories", () => {
  // Cursor has its own beta and forms.
  beforeEach(async () => {
    await installUnevenly();
    await installCollection("studio/docs", ["drafts", "forms"], []);

    for (const name of ["beta", "forms"]) {
      await sandbox.seedTargetFolder("cursor", name, unmanagedFiles);
    }
  });

  it("goes on asking, answer and all, after turning on another repository", async () => {
    const { user, click } = await openCursor();
    await click("Turn on all from acme/tools");
    await findQuestion("1 Skill");
    await findFilter("On 2");
    await user.click(answer("beta", "Replace it"));

    await click("Turn on from studio/slides");
    await expectToast("Turned on slides in Cursor.");
    await findFilter("On 3");
    expect(await findQuestion("1 Skill")).toBeVisible();
    expect(answer("beta", "Replace it")).toBeChecked();

    const messages = observeAnnouncements();
    await click("Turn on all from studio/docs");
    await findQuestion("2 Skills");
    expect(answer("beta", "Replace it")).toBeChecked();
    expect(answer("forms", "Replace it")).not.toBeChecked();
    await vi.waitFor(() =>
      expect(messages).toContain(
        "Cursor already had its own version of 1 Skill, so Loadout left it alone."
      )
    );

    await findFilter("On 4");
    await user.click(answer("forms", "Keep it"));
    await click("Replace 1 folder");
    await expectToast("Turned on beta in Cursor.");
    expect(
      screen.queryByRole("region", { name: /its own version/ })
    ).toBeNull();
    expect(await filesIn(sandbox.skillFolderIn("cursor", "forms"))).toEqual(
      unmanagedFiles
    );
  });

  it("only takes back the last question with Undo, and its answer", async () => {
    const { user, click } = await openCursor();
    await click("Turn on all from acme/tools");
    await findQuestion("1 Skill");
    await findFilter("On 2");
    await user.click(answer("beta", "Replace it"));
    await click("Turn on all from studio/docs");
    await findQuestion("2 Skills");
    await user.click(answer("forms", "Replace it"));

    await findFilter("On 3");
    await click(undoInCursor);
    await findQuestion("1 Skill");
    await findFilter("On 2");
    expect(answer("beta", "Replace it")).toBeChecked();
    expect(await skillsInCursor()).toEqual(["alpha", "beta", "forms", "notes"]);

    await click("Turn on all from studio/docs");
    await findQuestion("2 Skills");
    expect(answer("forms", "Replace it")).not.toBeChecked();
  });

  it("doesn't ask again once the user keeps one from its switch", async () => {
    const { user, click } = await openCursor();
    await click("Turn on all Skills");
    await findQuestion("2 Skills");
    await findFilter("On 4");
    await user.click(answer("beta", "Replace it"));
    await click("acme/tools");
    const toggle = screen.getByRole("switch", { name: "beta in Cursor" });
    await user.click(toggle);
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Keep it" }));
    expect(toggle).toHaveFocus();
    expect(await findQuestion("1 Skill")).toBeVisible();
    expect(answer("forms", "Replace it")).not.toBeChecked();
  });

  it("asks about all of them after turning on every Skill", async () => {
    const { click } = await openCursor();
    await click("Turn on all Skills");
    await expectToast("Turned on 3 Skills in Cursor.");
    expect(await findQuestion("2 Skills")).toBeVisible();
    expect(await findFilter("Off 2")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Turn on/ })).toBeNull();
  });

  it("only asks about those a search leaves in the list", async () => {
    const { user, click } = await openCursor();
    await user.type(screen.getByRole("searchbox"), "acme");
    await click("Turn on these from acme/tools");
    expect(await findQuestion("1 Skill")).toBeVisible();
    expect(answer("beta", "Replace it")).not.toBeChecked();
  });
});

it("goes on asking even if Undo turns off the last Skill", async () => {
  await installInClaude();
  await sandbox.seedTargetFolder("cursor", "slides", unmanagedFiles);
  const { user, click, choose } = await openCursor();
  await choose(/^Everything from some repositories/);
  await user.click(screen.getByRole("checkbox", { name: /^studio\/slides/ }));
  await click("Continue");
  await findQuestion("1 Skill");
  await user.click(answer("slides", "Replace it"));
  await click("Turn on all from acme/tools");
  await findFilter("On 2");

  await click(undoInCursor);
  await findFilter("On 0");
  expect(await findQuestion("1 Skill")).toBeVisible();
  expect(answer("slides", "Replace it")).toBeChecked();
});
