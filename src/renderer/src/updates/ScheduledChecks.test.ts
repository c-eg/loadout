import userEvent from "@testing-library/user-event";
import { fireEvent, screen, waitFor } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import {
  disconnectGitHub,
  useCoreSandbox,
} from "../../../core/testing/core-sandbox";
import {
  pdfToolsFiles,
  revisedPdfToolsFiles as revised,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import {
  expectToast,
  findSkillRow,
  openTool,
  showUpdates,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";
import {
  updateCheckSteps,
  repository,
  allClear,
  checkButton,
  check,
  returnAfter,
  scheduledResult,
} from "../testing/update-checks";

const sandbox = useCoreSandbox();
const { makePrivate, installPair } = updateCheckSteps(sandbox);

afterEach(() => {
  vi.useRealTimers();
});

describe("checks Loadout runs by itself", () => {
  it("stay silent, filling in Updates and following a tray check once", async () => {
    await installPair();
    const engine = sandbox.launchEngine();
    const { finishScheduledCheck, navigate } = renderLoadout(engine);
    await findSkillRow("pdf-tools");
    sandbox.github.publish(repository, { files: revised });
    const result = await engine.checkForUpdates();
    finishScheduledCheck({ kind: "background" });
    await fireEvent.focus(window);
    // A Windows notification leads here.
    navigate("updates");
    expect(
      await screen.findByRole("button", { name: "Update pdf-tools" })
    ).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(screen.queryByText("1 update available.")).toBeNull();
    finishScheduledCheck({ kind: "manual", result });
    await expectToast("1 update available.");
    finishScheduledCheck({
      kind: "manual",
      result: await engine.checkForUpdates(),
    });
    await expectToast("No check ran. Updates shows when you can check again.");
  });

  it("show a failure on Updates until a check gets through", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    let offline = false;
    const user = userEvent.setup();
    const { finishScheduledCheck } = renderLoadout({
      ...engine,
      async checkForUpdates() {
        if (offline) {
          throw new Error("Offline.");
        }

        return engine.checkForUpdates();
      },
    });
    await findSkillRow("pdf-tools");
    finishScheduledCheck({
      kind: "error",
      message: "GitHub couldn't be reached.",
    });
    await nextTick();
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    await showUpdates(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Automatic update check failed: GitHub couldn't be reached."
    );
    await check(user);
    await expectToast(allClear);
    expect(screen.queryByRole("alert")).toBeNull();

    offline = true;
    await returnAfter(60_000);
    await check(user);
    await screen.findByRole("alert");
    sandbox.github.publish(repository, { files: revised });
    vi.setSystemTime(Date.now() + 24 * 3_600_000);
    finishScheduledCheck(await scheduledResult(engine));
    await screen.findByRole("button", { name: "Update pdf-tools" });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.queryByText(allClear)).toBeNull();
  });

  it("leave a problem on another screen alone when they fail", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
    const user = userEvent.setup();
    const { finishScheduledCheck } = renderLoadout({
      ...sandbox.launchEngine(),
      setSkillActiveInTarget: () =>
        Promise.reject(new Error("the disk is full")),
    });
    await openTool(user, "Cursor");
    await user.click(
      screen.getByRole("switch", { name: "pdf-tools in Cursor" })
    );
    await screen.findByText(/the disk is full/);
    finishScheduledCheck({ kind: "error", message: "GitHub is away." });
    await showUpdates(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Automatic update check failed: GitHub is away."
    );
    await openTool(user, "All Skills");
    expect(screen.getByText(/the disk is full/)).toBeVisible();
  });

  it("explain a Library they couldn't read again until a later one can", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    let fail = false;
    const user = userEvent.setup();
    const { finishScheduledCheck } = renderLoadout({
      ...engine,
      async getLibraryOverview() {
        if (fail) {
          throw new Error("Read failed.");
        }

        return engine.getLibraryOverview();
      },
    });
    await findSkillRow("pdf-tools");
    fail = true;
    await showUpdates(user);
    finishScheduledCheck(await scheduledResult(engine));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't refresh your Library: Read failed."
    );
    fail = false;
    await returnAfter(60_000);
    await waitFor(() =>
      expect(checkButton()).not.toHaveAttribute("aria-disabled")
    );
    await check(user);
    await expectToast(allClear);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("revise a problem the user can still see, and clear it once they get through", async () => {
    await installPair();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 0, 1, 11, 29, 50));
    const reconnect = disconnectGitHub(sandbox);
    const engine = sandbox.launchEngine();
    await engine.setUpdateSettings({
      frequency: "6h",
      autoApplyUpdates: false,
    });
    const { finishScheduledCheck } = renderLoadout(engine);
    await check();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/try again at 11:30/i);
    vi.setSystemTime(Date.now() + 6 * 3_600_000);
    const failed = await scheduledResult(engine);
    expect(failed).toMatchObject({
      message: expect.stringMatching(/internet connection/),
    });
    finishScheduledCheck(failed);
    await waitFor(() =>
      expect(alert).toHaveTextContent(/try again at (5|17):30/i)
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    reconnect();
    makePrivate("acme/slides", slidesFiles);
    vi.setSystemTime(Date.now() + 15 * 60_000);
    finishScheduledCheck(await scheduledResult(engine));
    await screen.findByRole("heading", { name: "Couldn’t check" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("update a warning in place as Sources come back", async () => {
    await installPair();
    makePrivate(repository, pdfToolsFiles);
    makePrivate("acme/slides", slidesFiles);
    let now = 0;
    const engine = sandbox.launchEngine(undefined, () => now);
    const { finishScheduledCheck } = renderLoadout(engine);
    await check();
    await expectToast("Couldn't check 2 Skills.");
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    now += 24 * 3_600_000;
    finishScheduledCheck(await scheduledResult(engine));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Couldn't check 1 Skill."
      )
    );
    expect(screen.queryByRole("listitem", { name: "slides" })).toBeNull();
    sandbox.github.publish(repository, { files: pdfToolsFiles });
    now += 24 * 3_600_000;
    finishScheduledCheck(await scheduledResult(engine));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(
      screen.getByRole("heading", { name: "Everything is up to date" })
    ).toBeVisible();
  });
});
