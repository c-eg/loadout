import { readdir } from "node:fs/promises";
import userEvent from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import type { CoreEngine } from "../../../core/api";
import {
  previewOnlySkill,
  useCoreSandbox,
} from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  collectionFiles,
  namedSkillFiles,
  pdfToolsFiles,
} from "../../../core/testing/skill-fixtures";
import { expectToast } from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();

// Cursor has notes. Claude Code also has alpha and beta from acme/tools and
// charts from studio/charts.
async function installUnevenly() {
  await sandbox.enableTargets("claude-code", "cursor");
  sandbox.github.publish("acme/tools", {
    files: collectionFiles(["alpha", "beta"]),
  });
  const engine = sandbox.launchEngine();
  const { skills } = await engine.previewSource("acme/tools");
  await engine.installSkills(
    skills.map(({ source }) => ({ source, targetIds: ["claude-code"] }))
  );
  await sandbox.installSkill("studio/charts", namedSkillFiles("charts"), [
    "claude-code",
  ]);
  await sandbox.installSkill("studio/notes", namedSkillFiles("notes"), [
    "claude-code",
    "cursor",
  ]);
}

async function showNotActiveInCursor(engine: CoreEngine) {
  const user = userEvent.setup();
  renderLoadout(engine);
  await user.selectOptions(
    await screen.findByRole("combobox", { name: "Filter by AI tool" }),
    "cursor"
  );
  await user.click(screen.getByRole("button", { name: /^Not active/ }));
  return user;
}

function shownSkills() {
  return within(screen.getByRole("group", { name: "Managed Skills" }))
    .queryAllByRole("listitem")
    .map((row) => row.getAttribute("aria-label"));
}

const turnOnTools = "Turn on all 2 from acme/tools in Cursor";
const turnOnCharts = "Turn on 1 from studio/charts in Cursor";

describe("Turning on a repository's Skills in one AI tool", () => {
  it("lists what isn't active in the chosen AI tool and turns on one repository", async () => {
    await installUnevenly();
    const user = await showNotActiveInCursor(sandbox.launchEngine());
    expect(screen.getByRole("button", { name: "Not active 3" })).toBeVisible();
    expect(shownSkills()).toEqual(["alpha", "beta", "charts"]);

    await user.click(screen.getByRole("button", { name: turnOnTools }));

    await expectToast("Turned on 2 Skills in Cursor.");
    await vi.waitFor(() => expect(shownSkills()).toEqual(["charts"]));
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "alpha",
      "beta",
      "notes",
    ]);
    expect(screen.getByRole("button", { name: "Expand charts" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: turnOnCharts }));
    expect(
      await screen.findByRole("heading", {
        name: "Every managed Skill is active in Cursor",
      })
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Clear filters" })).toHaveFocus();
  });

  it("turns on only the Skills shown while searching", async () => {
    await installUnevenly();
    const user = await showNotActiveInCursor(sandbox.launchEngine());
    await user.type(screen.getByRole("searchbox"), "alpha");

    await user.click(
      screen.getByRole("button", {
        name: "Turn on 1 from acme/tools in Cursor",
      })
    );

    await expectToast("Turned on alpha in Cursor.");
    expect(await readdir(sandbox.skillsFolderOf("cursor"))).toEqual([
      "alpha",
      "notes",
    ]);
  });

  it("offers Not active only for one AI tool and returns to All without it", async () => {
    await installUnevenly();
    const user = await showNotActiveInCursor(sandbox.launchEngine());

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Filter by AI tool" }),
      ""
    );

    expect(screen.queryByRole("button", { name: /^Not active/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Turn on/ })).toBeNull();
    expect(screen.getByRole("button", { name: "All 4" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("shows what was turned on while asking about the AI tool's own Skill", async () => {
    await installUnevenly();
    await sandbox.seedTargetFolder("cursor", "beta", {
      "SKILL.md": "my own Skill",
    });
    const user = await showNotActiveInCursor(sandbox.launchEngine());
    await user.click(screen.getByRole("button", { name: turnOnTools }));

    const dialog = within(
      await screen.findByRole("alertdialog", {
        name: "Cursor already has its own beta",
      })
    );
    expect(shownSkills()).toEqual(["beta", "charts"]);
    await user.click(
      dialog.getByRole("checkbox", { name: "beta, replace in Cursor" })
    );
    await user.click(dialog.getByRole("button", { name: "Replace 1 folder" }));

    await expectToast("Turned on beta in Cursor.");
    expect(await filesIn(sandbox.skillFolderIn("cursor", "beta"))).toEqual(
      namedSkillFiles("beta")
    );
    await vi.waitFor(() => expect(shownSkills()).toEqual(["charts"]));
  });

  it("still asks about the AI tool's own Skill when the Library can't be read again yet", async () => {
    await installUnevenly();
    await sandbox.seedTargetFolder("cursor", "beta", {
      "SKILL.md": "my own Skill",
    });
    const engine = sandbox.launchEngine();
    let failing = false;
    const user = await showNotActiveInCursor({
      ...engine,
      async turnOnSkills(request) {
        failing = true;
        return engine.turnOnSkills(request);
      },
      async getLibraryOverview() {
        if (!failing) return engine.getLibraryOverview();
        failing = false;
        throw new Error("busy");
      },
    });
    await user.click(screen.getByRole("button", { name: turnOnTools }));

    const dialog = within(
      await screen.findByRole("alertdialog", {
        name: "Cursor already has its own beta",
      })
    );
    await user.click(dialog.getByRole("button", { name: "Keep it" }));

    await expectToast("Turned on alpha in Cursor.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("explains a failure and keeps the list", async () => {
    await installUnevenly();
    const user = await showNotActiveInCursor({
      ...sandbox.launchEngine(),
      turnOnSkills: () => Promise.reject(new Error("the disk is full")),
    });
    const action = screen.getByRole("button", { name: turnOnTools });

    await user.click(action);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't turn on Skills in Cursor: the disk is full"
    );
    expect(shownSkills()).toEqual(["alpha", "beta", "charts"]);
    expect(action).toHaveFocus();
  });

  it("ignores a second press while the first is still working", async () => {
    await installUnevenly();
    const engine = sandbox.launchEngine();
    const held = gate();
    const turnOnSkills = vi.fn<CoreEngine["turnOnSkills"]>(async (request) => {
      await held.waiting;
      return engine.turnOnSkills(request);
    });
    const user = await showNotActiveInCursor({ ...engine, turnOnSkills });
    const action = screen.getByRole("button", { name: turnOnTools });

    await user.click(action);
    expect(action).toHaveAttribute("aria-disabled", "true");
    await user.click(action);
    held.release();

    await expectToast("Turned on 2 Skills in Cursor.");
    expect(turnOnSkills).toHaveBeenCalledTimes(1);
  });

  it("updates the AI Tools count", async () => {
    await installUnevenly();
    const user = await showNotActiveInCursor(sandbox.launchEngine());
    await user.click(screen.getByRole("button", { name: turnOnTools }));
    await expectToast("Turned on 2 Skills in Cursor.");

    await user.click(screen.getByRole("button", { name: "AI Tools" }));

    const cursor = await screen.findByRole("listitem", { name: "Cursor" });
    expect(
      await within(cursor).findByText("3 of 4 Managed Skills")
    ).toBeVisible();
  });
});

describe("Skills added after an AI tool was set up", () => {
  it("shows a Skill added to one AI tool as not active in the other", async () => {
    await installUnevenly();
    sandbox.github.publish("acme/pdf", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(engine, "acme/pdf");
    await engine.installSkills([{ source, targetIds: ["claude-code"] }]);

    await showNotActiveInCursor(engine);

    expect(shownSkills()).toEqual(["pdf-tools", "alpha", "beta", "charts"]);
  });
});
