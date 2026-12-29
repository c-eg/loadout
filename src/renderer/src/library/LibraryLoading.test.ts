import { setImmediate } from "node:timers/promises";
import { fireEvent, screen } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { pdfToolsFiles } from "../../../core/testing/skill-fixtures";
import { observeAnnouncements, politeRegion } from "../testing/announcements";
import { holdResponses } from "../testing/hold-responses";
import { findSideItem, findSkillRow, tab } from "../testing/loadout-queries";
import { appShellSteps, controlFrames } from "../testing/app-shell";

const sandbox = useCoreSandbox();
const { publishPdfToolsUpdate, openLoadout } = appShellSteps(sandbox);

afterEach(() => {
  vi.useRealTimers();
});

describe("loading", () => {
  it("withdraws startup progress if the Library opens before the region is ready", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const { held, hold } = holdResponses();
    const nextFrame = controlFrames();
    openLoadout({
      ...engine,
      getLibraryOverview: () => hold(engine.getLibraryOverview),
    });
    const messages = observeAnnouncements();
    await nextFrame();
    held[0]!.answer();
    await findSkillRow("pdf-tools");
    await nextFrame();
    expect(messages).toEqual([]);
  });

  it("reports initial loading on each screen until the data arrives", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const { held, hold } = holdResponses();
    const nextFrame = controlFrames();
    const { show } = openLoadout({
      ...engine,
      getLibraryOverview: () => hold(engine.getLibraryOverview),
      getAppearance: () => hold(engine.getAppearance),
      getGitHubStatus: () => hold(engine.getGitHubStatus),
    });
    const region = politeRegion();
    expect(region.textContent).toBe("");
    const messages = observeAnnouncements();
    await nextFrame();
    expect(region.textContent).toBe("");
    await nextFrame();
    expect(region).toHaveTextContent("Opening your Library…");
    expect(screen.queryAllByRole("status", { hidden: true })).toHaveLength(0);
    await show("Settings");
    expect(politeRegion()).toBe(region);
    expect(messages).toEqual([
      "Opening your Library…",
      "Looking for AI tools on this computer…",
      "Loading theme…",
      "Checking GitHub…",
    ]);

    for (const response of held) {
      response.answer();
    }

    await vi.waitFor(() => expect(region.textContent).toBe(""));
    expect(screen.getByRole("radio", { name: "System" })).toBeChecked();
  });
});

describe("refreshing in the background", () => {
  it("reads the Library once on opening, on focus and after a Skill Update Check", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const getLibraryOverview = vi.spyOn(engine, "getLibraryOverview");
    const { show, click } = openLoadout(engine);
    await findSkillRow("pdf-tools");
    expect(getLibraryOverview).toHaveBeenCalledTimes(1);

    await sandbox.enableTargets("cursor");
    await fireEvent.focus(window);
    await findSideItem("Cursor");
    expect(getLibraryOverview).toHaveBeenCalledTimes(2);

    publishPdfToolsUpdate();
    await show("Updates");
    await click("Check now");
    await screen.findByRole("button", { name: "Update pdf-tools" });
    expect(getLibraryOverview).toHaveBeenCalledTimes(3);
  });

  it("keeps the last good Library after a failed refresh and catches up on focus", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const getLibraryOverview = vi.fn<typeof engine.getLibraryOverview>(
      engine.getLibraryOverview
    );
    openLoadout({ ...engine, getLibraryOverview });
    const row = await findSkillRow("pdf-tools");
    await sandbox.enableTargets("cursor");
    getLibraryOverview.mockRejectedValueOnce(new Error("Disk busy."));
    await fireEvent.focus(window);
    // Let the rejected overview and Vue's render queue settle before retrying.
    await setImmediate();
    expect(getLibraryOverview).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(row).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Cursor/ })).toBeNull();
    await fireEvent.focus(window);
    expect(await findSideItem("Cursor")).toBeVisible();
  });

  it("opens a Library that failed at first only once, keeping what the user did next", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    let reads = 0;
    const { held, hold } = holdResponses();
    const { show, click } = openLoadout({
      ...engine,
      getLibraryOverview: () => {
        reads += 1;

        if (reads === 1) {
          return Promise.reject(new Error("Disk busy."));
        }

        return hold(() => engine.getLibraryOverview());
      },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't open your Library: Disk busy."
    );
    await fireEvent.focus(window);
    await show("Settings");
    await show("Library");
    await vi.waitFor(() => expect(held).not.toHaveLength(0));
    held[0]!.answer();
    await click("Add Skills");
    await setImmediate();
    expect(
      screen.getByRole("textbox", { name: "GitHub repository" })
    ).toBeVisible();
    expect(reads).toBe(2);
  });

  it("tries again when the user asks after the Library couldn't open", async () => {
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const { click } = openLoadout({
      ...engine,
      getLibraryOverview: vi
        .fn<typeof engine.getLibraryOverview>(engine.getLibraryOverview)
        .mockRejectedValueOnce(new Error("Disk busy.")),
    });
    await click("Try again");
    expect(screen.getByRole("main")).toHaveFocus();
    expect(await findSkillRow("pdf-tools")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the newest AI tools when two refreshes overlap", async () => {
    await sandbox.installAiTool("claude-code");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const clashing = sandbox.launchEngineWithOpenCodeClash("claude-code");
    let clash = false;
    let holding = false;
    const { held, hold } = holdResponses();
    openLoadout({
      ...engine,
      // Each read sees the folders as they were when it was asked for.
      getLibraryOverview: () => {
        const read = (clash ? clashing : engine).getLibraryOverview();

        return holding ? hold(() => read) : read;
      },
    });
    await findSkillRow("pdf-tools");
    holding = true;
    await fireEvent.focus(window);
    clash = true;
    await fireEvent.focus(window);
    holding = false;

    for (const { answer, answered } of held.splice(0)) {
      answer();
      await answered;
    }

    await vi.waitFor(() =>
      expect(tab("Settings")).toHaveAccessibleDescription(
        "An AI tool is paused"
      )
    );
  });
});
