import userEvent from "@testing-library/user-event";
import { fireEvent, screen, waitFor, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  delayBranchResponse,
  useCoreSandbox,
} from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles as revised,
  skillMarkdown,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import {
  observeAnnouncements,
  politeRegion,
  waitForAnnouncer,
} from "../testing/announcements";
import {
  expectToast,
  findAddButton,
  findPlace,
  findSkillRow,
  findSkills,
  openSkill,
  openTool,
  showUpdates,
  tab,
  waitForSwitch,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";
import {
  updateCheckSteps,
  repository,
  allClear,
  available,
  checkButton,
  findWait,
  check,
  button,
  returnAfter,
  scheduledResult,
  askToRemove,
  withDelayedResult,
} from "../testing/update-checks";

const sandbox = useCoreSandbox();
const { makePrivate, installPair } = updateCheckSteps(sandbox);

afterEach(() => {
  vi.useRealTimers();
});

describe("checking for new versions", () => {
  it("stays quiet when quick, then says it's checking, and never blocks other changes", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const branch = delayBranchResponse(sandbox);
    const engine = sandbox.launchEngine();
    const checkForUpdates = vi.fn<typeof engine.checkForUpdates>(
      engine.checkForUpdates
    );
    const user = userEvent.setup();
    renderLoadout({ ...engine, checkForUpdates });
    await showUpdates(user);
    await screen.findByRole("button", { name: "Check now" });
    vi.useFakeTimers();
    await fireEvent.click(checkButton());
    expect(checkButton()).toHaveAttribute("aria-disabled", "true");
    checkButton().click();
    expect(checkForUpdates).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(199);
    expect(checkButton()).toHaveTextContent("Check now");
    await vi.advanceTimersByTimeAsync(1);
    expect(checkButton()).toHaveTextContent("Checking…");
    expect(politeRegion()).toHaveTextContent("Checking for updates…");
    vi.useRealTimers();
    await branch.started;
    await openTool(user, "All Skills");
    await openSkill(user, "pdf-tools");
    await user.click(screen.getByRole("switch", { name: "Cursor" }));
    await waitForSwitch("Cursor", "on");
    branch.release();
    await expectToast(allClear);
    expect(screen.getByRole("switch", { name: "Cursor" })).toBeChecked();
  });

  it("keeps a fast check quiet through a slow refresh and preserves changes made meanwhile", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const refresh = gate();
    const captured = gate();
    let delay = false;
    const user = userEvent.setup();
    renderLoadout({
      ...engine,
      async checkForUpdates() {
        const result = await engine.checkForUpdates();
        delay = true;
        return result;
      },
      async getLibraryOverview() {
        const overview = await engine.getLibraryOverview();
        if (delay) {
          delay = false;
          captured.release();
          await refresh.waiting;
        }
        return overview;
      },
    });
    await check(user);
    await captured.waiting;
    expect(checkButton()).toHaveTextContent("Check now");
    await openTool(user, "All Skills");
    await openSkill(user, "pdf-tools");
    const cursor = screen.getByRole("switch", { name: "Cursor" });
    await user.click(cursor);
    await waitForSwitch("Cursor", "on");
    refresh.release();
    await expectToast(allClear);
    expect(cursor).toBeChecked();
    expect(cursor).toHaveFocus();
  });

  it("says when it can check again, without announcing each second", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await showUpdates(user);
    await screen.findByText("Not checked yet");
    await waitForAnnouncer();
    const messages = observeAnnouncements();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    await fireEvent.click(checkButton());
    await screen.findByRole("status");
    expect(checkButton()).toHaveAttribute("aria-disabled", "true");
    expect(checkButton()).toHaveAccessibleDescription(/^Check again at \d/);
    expect(messages).toEqual([expect.stringMatching(/^Check again at \d/)]);
    const requests = sandbox.github.branchRequests.length;
    await vi.advanceTimersByTimeAsync(59_999);
    await fireEvent.click(checkButton());
    expect(sandbox.github.branchRequests).toHaveLength(requests);
    await vi.advanceTimersByTimeAsync(1);
    expect(checkButton()).not.toHaveAttribute("aria-disabled");
    expect(checkButton()).toHaveAccessibleDescription(
      "Last checked 1 minute ago"
    );
    expect(messages).toHaveLength(2);
    expect(messages[1]).toBe(available);
    expect(sandbox.github.branchRequests).toHaveLength(requests);
  });

  it("restores a scheduled wait after a restart and catches up after sleep", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 0, 1, 11, 30));
    const engine = sandbox.launchEngine();
    const first = renderLoadout(engine);
    await findSkillRow("pdf-tools");
    const messages = observeAnnouncements();
    first.finishScheduledCheck(await scheduledResult(engine));
    await showUpdates();
    expect(await findWait()).toHaveTextContent("11:31:00");
    expect(messages).toEqual([]);
    const requests = sandbox.github.branchRequests.length;
    first.unmount();
    vi.setSystemTime(Date.now() + 30_000);
    renderLoadout(sandbox.launchEngine());
    await showUpdates();
    expect(await findWait()).toHaveTextContent("11:31:00");
    vi.setSystemTime(Date.now() + 90_000);
    await fireEvent(document, new Event("visibilitychange"));
    expect(checkButton()).not.toHaveAttribute("aria-disabled");
    expect(checkButton()).toHaveAccessibleDescription(/^Last checked/);
    expect(sandbox.github.branchRequests).toHaveLength(requests);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("stays unavailable until it knows when it can check again", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const held = gate();
    renderLoadout({
      ...engine,
      async getUpdateCheckState() {
        const state = await engine.getUpdateCheckState();
        if (state.kind === "waiting") await held.waiting;
        return state;
      },
    });
    await check();
    await expectToast(allClear);
    expect(checkButton()).toHaveAttribute("aria-disabled", "true");
    held.release();
    await findWait();
  });

  it("recovers a missed wait on focus without checking again", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await sandbox.launchEngine().checkForUpdates();
    const requests = sandbox.github.branchRequests.length;
    const engine = sandbox.launchEngine();
    renderLoadout({
      ...engine,
      getUpdateCheckState: vi
        .fn<typeof engine.getUpdateCheckState>(engine.getUpdateCheckState)
        .mockRejectedValueOnce(new Error("Read failed.")),
    });
    await showUpdates();
    await screen.findByRole("button", { name: "Check now" });
    expect(screen.queryByText(/^Check again at /)).toBeNull();
    await fireEvent.focus(window);
    expect(await findWait()).toBeVisible();
    expect(sandbox.github.branchRequests).toHaveLength(requests);
  });

  it("keeps a newer wait when an older read returns last", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const held = gate();
    const captured = gate();
    let delay = false;
    renderLoadout({
      ...engine,
      async getUpdateCheckState() {
        const state = await engine.getUpdateCheckState();
        if (delay) {
          delay = false;
          captured.release();
          await held.waiting;
        }
        return state;
      },
    });
    await findSkillRow("pdf-tools");
    delay = true;
    await fireEvent.focus(window);
    await captured.waiting;
    await check();
    await findWait();
    held.release();
    await new Promise((resolve) => setTimeout(resolve));
    expect(checkButton()).toHaveAttribute("aria-disabled", "true");
  });

  it("notices there is nothing left to check without calling it a success", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    renderLoadout(engine);
    await findSkillRow("pdf-tools");
    await engine.removeSkillFromLibrary("pdf-tools");
    await check();
    expect(
      await screen.findByRole("heading", { name: "No Skills to check yet" })
    ).toBeVisible();
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("what a check reports", () => {
  it("says there is nothing to check from the tray, even while it has to wait", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const { finishScheduledCheck } = renderLoadout(engine);
    const user = userEvent.setup();
    await check(user);
    await expectToast("All Skills are up to date.");
    const { confirm } = await askToRemove(user);
    await confirm();
    await screen.findByRole("heading", { name: "Your Library is empty" });
    const result = await engine.checkForUpdates();
    expect(result).toMatchObject({ kind: "skipped", reason: "waiting" });
    finishScheduledCheck({ kind: "manual", result });
    await expectToast("No Skills to check.");
  });

  it("counts automatic updates once each and leaves an edited copy alone", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
    const edited = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      notes: "mine",
    });
    sandbox.github.publish(repository, { files: revised });
    for (const name of ["slides", "charts"]) {
      await sandbox.installSkill(`acme/${name}`, namedSkillFiles(name), []);
      sandbox.github.publish(`acme/${name}`, {
        files: {
          "SKILL.md": skillMarkdown(`name: ${name}\ndescription: Revised.`),
        },
      });
    }
    const engine = sandbox.launchEngine();
    await engine.setUpdateSettings({
      frequency: "manual",
      autoApplyUpdates: true,
    });
    renderLoadout(engine);
    await check();
    await expectToast("3 Skills updated automatically.");
    expect(
      within(screen.getByRole("main")).queryByRole("button", {
        name: /^Update(?!s)/,
      })
    ).toBeNull();
    expect(await engine.listLibrarySkills()).toMatchObject([
      { description: "Revised." },
      {
        description: "Updated instructions.",
        activeTargets: [{ copy: "modified" }],
      },
      { description: "Revised." },
    ]);
    expect(await filesIn(edited)).toEqual({ ...pdfToolsFiles, notes: "mine" });
  });

  it.each([
    { autoApplyUpdates: true, outcome: "1 Skill updated automatically." },
    { autoApplyUpdates: false, outcome: "1 update available." },
  ])(
    "combines '$outcome' with what it couldn't check in one lasting warning",
    async ({ autoApplyUpdates, outcome }) => {
      await sandbox.installSkill(repository, pdfToolsFiles, []);
      sandbox.github.publish(repository, { files: revised });
      const engine = sandbox.launchEngine();
      await engine.setUpdateSettings({ frequency: "manual", autoApplyUpdates });
      const shared = "acme/decks";
      sandbox.github.publish(shared, {
        files: {
          "slides/SKILL.md": slidesFiles["SKILL.md"],
          "charts/SKILL.md": namedSkillFiles("charts")["SKILL.md"],
        },
      });
      const { skills } = await engine.previewSource(shared);
      await engine.installSkills(
        skills.map(({ source }) => ({ source, targetIds: [] }))
      );
      sandbox.github.publish(shared, { files: { readme: "Moved." } });
      const user = userEvent.setup();
      renderLoadout(engine);
      await showUpdates(user);
      await screen.findByRole("button", { name: "Check now" });
      vi.useFakeTimers();
      await fireEvent.click(checkButton());
      const warning = await vi.waitFor(() => screen.getByRole("status"), {
        timeout: 4000,
      });
      expect(warning).toHaveTextContent(
        `Checked 1 of 3 Skills. ${outcome} 2 Sources unavailable.`
      );
      await vi.advanceTimersByTimeAsync(20_000);
      expect(warning).toBeVisible();
      vi.useRealTimers();
      expect(screen.queryByRole("alert")).toBeNull();
      await user.click(tab("Settings"));
      await user.click(button("View affected Skills"));
      expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
      expect(await findPlace("Updates")).toHaveAttribute(
        "aria-current",
        "page"
      );
      for (const name of ["slides", "charts"])
        expect(screen.getByRole("listitem", { name })).toHaveTextContent(
          `no folder at ${name}`
        );
      expect(warning).not.toBeInTheDocument();
    }
  );

  it("drops what the user settles from a warning that stays", async () => {
    await installPair();
    sandbox.github.publish(repository, { files: revised });
    makePrivate("acme/slides", slidesFiles);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await check(user);
    const warning = await screen.findByRole("status");
    expect(warning).toHaveTextContent(
      "Checked 1 of 2 Skills. 1 update available. 1 Source unavailable."
    );
    await user.click(button("Update pdf-tools"));
    await waitFor(() =>
      expect(warning).toHaveTextContent(
        /^Checked 1 of 2 Skills\. 1 Source unavailable\.$/
      )
    );
    const { confirm } = await askToRemove(user, "slides");
    await confirm();
    await expectToast("Removed slides from your Library.");
    await waitFor(() =>
      expect(screen.queryByText(/Source unavailable/)).toBeNull()
    );
  });

  it("doesn't call everything up to date after a Skill is added meanwhile", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    const { pending, engine } = withDelayedResult(sandbox.launchEngine());
    const user = userEvent.setup();
    renderLoadout(engine);
    await check(user);
    await openTool(user, "All Skills");
    await findSkills(user, "acme/slides");
    await user.click(await screen.findByRole("checkbox", { name: "slides" }));
    await user.click(await findAddButton());
    await findSkillRow("slides");
    pending.release();
    await expectToast("Update check finished.");
    expect(screen.queryByText(allClear)).toBeNull();
    // The page mustn't claim it either.
    await showUpdates(user);
    expect(
      await screen.findByRole("heading", { name: "Nothing needs a decision" })
    ).toBeVisible();
  });

  it("explains a Library it couldn't read again, then clears that", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    let fail = false;
    renderLoadout({
      ...engine,
      async getLibraryOverview() {
        if (fail) throw new Error("Read failed.");
        return engine.getLibraryOverview();
      },
    });
    const user = userEvent.setup();
    const row = await findSkillRow("pdf-tools");
    fail = true;
    await check(user);
    const notifications = within(
      await screen.findByRole("region", { name: "Notifications" })
    );
    expect(await notifications.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't refresh your Library: Read failed."
    );
    expect(row).toBeInTheDocument();
    fail = false;
    await returnAfter(60_000);
    await check(user);
    await notifications.findByText(allClear);
    expect(notifications.queryByRole("alert")).toBeNull();
  });
});
