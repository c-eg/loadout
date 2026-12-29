import { screen, waitFor, within } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import type { CoreEngine, UpdateProgress } from "../../../core/api";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import { expectToast, openSkill } from "../testing/loadout-queries";
import { row, updatesPageSteps } from "../testing/updates-page";

const sandbox = useCoreSandbox();
const { openUpdates, installOutdated } = updatesPageSteps(sandbox);

// Holds the update until it is released, reporting whatever progress the test
// asks for meanwhile.
function holdUpdate(engine: CoreEngine) {
  const pending = gate();
  let report: ((progress: UpdateProgress) => void) | undefined;
  const held: CoreEngine = {
    ...engine,
    async updateSkills(requests, onProgress) {
      report = onProgress;
      await pending.waiting;

      return engine.updateSkills(requests);
    },
  };

  return {
    engine: held,
    report: (progress: UpdateProgress) => report?.(progress),
    release: pending.release,
  };
}

function bar(name: string) {
  return screen.queryByRole("progressbar", { name: `Updating ${name}` });
}

describe("an update under way", () => {
  it("shows how far along each Skill is", async () => {
    const engine = await installOutdated(["alpha", "beta"], []);
    const reading = gate();
    let updated = false;
    const held = holdUpdate({
      ...engine,
      async updateSkills(requests) {
        const outcome = await engine.updateSkills(requests);
        updated = true;

        return outcome;
      },
      async getLibraryOverview() {
        if (updated) {
          await reading.waiting;
        }

        return engine.getLibraryOverview();
      },
    });
    const { click } = await openUpdates(held.engine);
    expect(screen.queryByRole("progressbar")).toBeNull();

    await click("Update all");
    // Nothing has arrived yet, so there is no telling how long it takes.
    expect(bar("alpha")).toBeVisible();
    expect(bar("alpha")).not.toHaveAttribute("value");
    expect(row("alpha")).toHaveTextContent("Starting…");
    expect(bar("beta")).toBeNull();
    expect(row("beta")).toHaveTextContent("Waiting");

    held.report({
      kind: "downloading",
      skillIndex: 1,
      downloadedFiles: 1,
      totalFiles: 4,
    });
    await waitFor(() => expect(row("beta")).toHaveTextContent("25%"));
    expect(bar("beta")).toHaveAttribute("value", "1");
    expect(bar("beta")).toHaveAttribute("max", "4");
    expect(row("alpha")).toHaveTextContent("Downloaded");

    held.report({ kind: "placing" });
    await waitFor(() => expect(row("alpha")).toHaveTextContent("Saving…"));
    expect(row("beta")).toHaveTextContent("Saving…");
    held.release();
    // The new versions are in place, but not on screen until it reads them.
    await expectToast("Updated 2 Skills.");

    for (const name of ["alpha", "beta"]) {
      expect(bar(name)).toHaveAttribute("value", "1");
      expect(bar(name)).toHaveAttribute("max", "1");
    }

    reading.release();
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  });

  it("only covers the Skill being updated, on its own page too", async () => {
    const held = holdUpdate(await installOutdated(["alpha", "beta"], []));
    const { click, user } = await openUpdates(held.engine);
    await click("Update alpha");
    expect(bar("alpha")).toBeVisible();
    expect(screen.getByRole("button", { name: "Update alpha" })).toHaveFocus();
    expect(
      within(row("beta")).getByRole("link", { name: /^See what changed/ })
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Loadout" }));
    const page = await openSkill(user, "alpha");
    expect(
      within(page).getByRole("progressbar", { name: "Updating alpha" })
    ).toBeVisible();
    held.release();
    await waitFor(() =>
      expect(within(page).queryByRole("progressbar")).toBeNull()
    );
  });

  it("goes away if the update has to ask about edits first", async () => {
    await sandbox.enableTargets("cursor");
    const { click } = await openUpdates(
      await installOutdated(["alpha"], ["cursor"])
    );
    await sandbox.seedTargetFolder("cursor", "alpha", { notes: "mine" });
    await click("Update alpha");
    await screen.findByRole("alertdialog", {
      name: "alpha was modified in Cursor",
    });
    expect(bar("alpha")).toBeNull();
    await click("Cancel");
    expect(row("alpha")).not.toHaveTextContent("Starting…");
  });

  it("goes away if the update fails", async () => {
    const engine = await installOutdated(["alpha"], []);
    const pending = gate();
    const { click } = await openUpdates({
      ...engine,
      async updateSkills() {
        await pending.waiting;
        throw new Error("the disk is full");
      },
    });
    await click("Update alpha");
    expect(bar("alpha")).toBeVisible();
    pending.release();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "the disk is full"
    );
    expect(bar("alpha")).toBeNull();
    expect(
      within(row("alpha")).getByRole("link", { name: /^See what changed/ })
    ).toBeVisible();
  });
});
