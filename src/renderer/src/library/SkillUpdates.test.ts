import { join } from "node:path";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { fireEvent, screen, within, waitFor } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import type { CoreEngine } from "../../../core/api";
import {
  delayBranchResponse,
  disconnectGitHub,
  installTwoBranches,
  previewOnlySkill,
  publishChangedFolder,
  useCoreSandbox,
} from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { withAllowance } from "../../../core/testing/fake-github-account";
import { gate } from "../../../core/testing/gate";
import {
  pdfToolsFiles,
  revisedPdfToolsFiles,
  skillMarkdown,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { renderLoadout } from "../testing/render-loadout";
import {
  observeAnnouncements,
  politeRegion,
  waitForAnnouncer,
} from "../testing/announcements";
import {
  expandManagedSkillRow,
  expectToast,
  findDismissNotification,
  findSkill,
  findManagedSkillRow,
  reviewInstallation,
} from "../testing/loadout-queries";

const sandbox = useCoreSandbox();
const repository = "acme/tools";
const revised = revisedPdfToolsFiles;

it("shows a tray check in-app once and follows a background alert without replaying it", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  await sandbox.installSkill("acme/slides", slidesFiles, []);
  const engine = sandbox.launchEngine();
  const { finishScheduledCheck, activateNotification } = renderLoadout(engine);
  await findManagedSkillRow("pdf-tools");
  await clickButton("Settings");
  sandbox.github.publish(repository, { files: revised });
  const result = await engine.checkForUpdates();
  finishScheduledCheck({ kind: "background" });
  await fireEvent(window, new Event("focus"));
  activateNotification({ kind: "updates" });
  expect(
    await screen.findByRole("button", {
      name: /Updates available/,
      pressed: true,
    })
  ).toBeVisible();
  await findManagedSkillRow("pdf-tools");
  expect(screen.queryByText("slides")).toBeNull();
  expect(screen.queryByText("1 update available.")).toBeNull();
  activateNotification({ kind: "all" });
  await findManagedSkillRow("slides");
  finishScheduledCheck({ kind: "manual", result });
  await expectToast("1 update available.");
});

it("opens the affected Skills from a Windows notification after the Library refresh", async () => {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  await sandbox.installSkill("acme/slides", slidesFiles, []);
  const engine = sandbox.launchEngine();
  const { activateNotification, finishScheduledCheck } = renderLoadout(engine);
  await findManagedSkillRow("slides");
  await clickButton("Settings");
  sandbox.github.publish(repository, { files: pdfToolsFiles, private: true });
  const result = await engine.checkForUpdates();
  if (result.kind !== "completed") throw new Error("Expected a check");
  finishScheduledCheck({ kind: "background" });
  activateNotification({
    kind: "affected",
    skills: result.skills.filter((skill) => skill.unavailableReason),
  });
  expect(
    await screen.findByRole("button", { name: "Show all Skills" })
  ).toBeVisible();
  expect(screen.getByText("Source unavailable")).toBeVisible();
  expect(screen.getByText("slides")).not.toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});

async function clickButton(name: string) {
  await fireEvent.click(await screen.findByRole("button", { name }));
}

async function check(user: UserEvent) {
  await user.click(
    await screen.findByRole("button", { name: "Check for Updates" })
  );
}

async function returnAfter(ms: number) {
  vi.setSystemTime(Date.now() + ms);
  await fireEvent(window, new Event("focus"));
}

function renderWithDelayedCheckResult() {
  const pending = gate();
  const engine = sandbox.launchEngine();
  renderLoadout({
    ...engine,
    async checkForUpdates() {
      const result = await engine.checkForUpdates();
      await pending.waiting;
      return result;
    },
  });
  return pending;
}

async function scheduledResult(engine: CoreEngine) {
  const result = await engine.checkForUpdatesIfDue();
  if (result.kind === "skipped") throw new Error("Expected a scheduled check.");
  return result;
}

async function joinCheckAndOpenConfirmation(now?: () => number) {
  const branch = delayBranchResponse(sandbox);
  const engine = sandbox.launchEngine(undefined, now);
  const user = userEvent.setup();
  const { finishScheduledCheck } = renderLoadout(engine);
  const row = await expandManagedSkillRow("pdf-tools");
  const scheduled = engine.checkForUpdatesIfDue();
  await branch.started;
  await check(user);
  const remove = within(row).getByRole("button", {
    name: "Remove from Library — pdf-tools",
  });
  await user.click(remove);
  const dialog = await screen.findByRole("alertdialog");
  branch.release();
  return { user, engine, scheduled, finishScheduledCheck, dialog, remove };
}

async function verifyRetryRecovery() {
  const requests = sandbox.github.branchRequests.length;
  await returnAfter(10_000);
  expect(
    await screen.findByRole("button", { name: "Retry" })
  ).not.toHaveAttribute("aria-disabled", "true");
  await fireEvent.click(await findDismissNotification());
  await fireEvent(window, new Event("focus"));
  await userEvent.setup().tab();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(sandbox.github.branchRequests).toHaveLength(requests);
}

async function interruptMixedCheck() {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  await sandbox.installSkill("acme/slides", slidesFiles, []);
  await sandbox.installSkill(
    "acme/zed",
    { "SKILL.md": skillMarkdown("name: zed\ndescription: Last.") },
    []
  );
  const { commitSha } = sandbox.github.publish(repository, {
    files: revised,
  });
  sandbox.github.publish("acme/slides", {
    files: slidesFiles,
    private: true,
  });
  const { request } = sandbox.account;
  sandbox.account.request = async (url, init) => {
    if (url.includes("/zed/branches/")) throw new Error("Offline");
    return request(url, init);
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  return {
    commitSha,
    reconnect: () => {
      sandbox.account.request = request;
    },
  };
}

describe("Library updates", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("defers feedback through a confirmation and drops obsolete progress and deadlines", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const pending = renderWithDelayedCheckResult();
    const user = userEvent.setup();
    const row = await expandManagedSkillRow("pdf-tools");
    const messages = observeAnnouncements();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    await fireEvent.click(
      screen.getByRole("button", { name: "Check for Updates" })
    );
    await fireEvent.click(
      within(row).getByRole("button", { name: /^Remove from Library/ })
    );
    const dialog = screen.getByRole("alertdialog");
    await vi.advanceTimersByTimeAsync(200);
    expect(screen.getByRole("button", { name: "Checking…" })).toBeVisible();
    expect(messages).toEqual([]);
    pending.release();
    await vi.waitFor(() =>
      expect(screen.getByText(/^Check again in /)).toBeVisible()
    );
    expect(messages).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(
      screen.getByRole("button", { name: "Check for Updates" })
    ).toBeVisible();
    expect(messages).toEqual([]);
    vi.useRealTimers();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "All Skills are up to date."
    );
    await waitForAnnouncer();
    expect(messages).toEqual(["Check for Updates is available again."]);
  });

  it("keeps update progress inline and speaks it only in the shell", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish(repository, { files: revised });
    const engine = sandbox.launchEngine();
    await engine.checkForUpdates();
    const pending = gate();
    renderLoadout({
      ...engine,
      async updateSkills(requests) {
        await pending.waiting;
        return engine.updateSkills(requests);
      },
    });
    const button = await screen.findByRole("button", { name: "Update All" });
    const messages = observeAnnouncements();
    await fireEvent.click(button);
    const progress = within(screen.getByRole("main")).getByText(
      "Updating Skills…"
    );
    expect(progress).toBeVisible();
    expect(progress).not.toHaveAttribute("role");
    await waitFor(() =>
      expect(politeRegion()).toHaveTextContent("Updating Skills…")
    );
    pending.release();
    await waitFor(() => expect(progress).not.toBeInTheDocument());
    expect(politeRegion().textContent).toBe("");
    expect(messages).toEqual(["Updating Skills…"]);
  });

  it("retires an applied update from a warning while keeping the affected Skill inspectable", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    sandbox.github.publish(repository, { files: revised });
    sandbox.github.publish("acme/slides", {
      files: slidesFiles,
      private: true,
    });
    renderLoadout(sandbox.launchEngine());
    const user = userEvent.setup();
    const row = await expandManagedSkillRow("pdf-tools");
    await check(user);
    const warning = await screen.findByRole("status");
    expect(warning).toHaveTextContent(
      /1 update available.*1 Source unavailable/
    );
    await user.click(screen.getByRole("button", { name: "Update All" }));
    expect(await within(row).findByText("Updated instructions.")).toBeVisible();
    expect(warning).not.toHaveTextContent("update available");
    expect(warning).toHaveTextContent("1 Source unavailable.");
    await user.click(
      screen.getByRole("button", { name: "View affected Skills" })
    );
    expect(screen.getByText("Source unavailable")).toBeVisible();
    expect(row).not.toBeVisible();
    await user.keyboard("{Enter}");
    expect(row).toBeVisible();
  });

  it("drops the inspection action as soon as removal is confirmed during a delayed interruption", async () => {
    await interruptMixedCheck();
    const engine = sandbox.launchEngine();
    const captured = gate();
    const held = gate();
    const rereading = gate();
    const reconciled = gate();
    renderLoadout({
      ...engine,
      async getUpdateCheckState() {
        const state = await engine.getUpdateCheckState();
        if (state.interruption?.unavailable) {
          captured.release();
          await held.waiting;
        } else if (state.interruption) {
          rereading.release();
          await reconciled.waiting;
        }
        return state;
      },
    });
    const user = userEvent.setup();
    const row = within(await expandManagedSkillRow("slides"));
    await check(user);
    await captured.waiting;
    await user.click(
      row.getByRole("button", { name: "Remove from Library — slides" })
    );
    const dialog = await screen.findByRole("alertdialog");
    held.release();
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(
      within(dialog).getByRole("button", { name: "Remove from Library" })
    );
    await screen.findByRole("button", { name: "All 2" });
    await rereading.waiting;
    expect(
      screen.queryByRole("button", { name: "View affected Skills" })
    ).toBeNull();
    reconciled.release();
    await screen.findByText(/Checked 1 of 2 Skills.*1 update available/);
    expect(
      screen.queryByRole("button", { name: "View affected Skills" })
    ).toBeNull();
  });

  it("inspects the latest scheduled failures even when the warning text is unchanged", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    sandbox.github.publish(repository, { files: pdfToolsFiles, private: true });
    let now = 0;
    const engine = sandbox.launchEngine(undefined, () => now);
    const { finishScheduledCheck } = renderLoadout(engine);
    const user = userEvent.setup();
    const slides = within(await expandManagedSkillRow("slides"));
    await check(user);
    const message = "Checked 1 of 2 Skills. 1 Source unavailable.";
    await screen.findByText(message);

    sandbox.github.publish(repository, { files: pdfToolsFiles });
    sandbox.github.publish("acme/slides", {
      files: slidesFiles,
      private: true,
    });
    now += 24 * 3_600_000;
    finishScheduledCheck(await scheduledResult(engine));
    await slides.findByText("Source unavailable");
    expect(screen.getByRole("status")).toHaveTextContent(message);
    await user.click(
      screen.getByRole("button", { name: "View affected Skills" })
    );
    expect(
      screen.getByRole("button", { name: "Show all Skills" })
    ).toHaveFocus();
    expect(screen.queryByRole("listitem", { name: "pdf-tools" })).toBeNull();
    expect(screen.getByRole("listitem", { name: "slides" })).toBeVisible();
  });

  it("does not transfer an open inspection to a same-name replacement during a scheduled check", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish(repository, { files: pdfToolsFiles, private: true });
    let now = 0;
    const engine = sandbox.launchEngine(undefined, () => now);
    const { finishScheduledCheck } = renderLoadout(engine);
    await expandManagedSkillRow("pdf-tools");
    const user = userEvent.setup();
    await check(user);
    await user.click(
      await screen.findByRole("button", { name: "View affected Skills" })
    );
    expect(
      screen.getByRole("button", { name: "Show all Skills" })
    ).toHaveFocus();

    await engine.removeSkillFromLibrary("pdf-tools");
    const replacement = "studio/forms";
    sandbox.github.publish(replacement, { files: revised });
    const { source } = await previewOnlySkill(engine, replacement);
    await engine.installSkills([{ source, targetIds: [] }]);
    sandbox.github.publish(replacement, { files: revised, private: true });
    now += 24 * 3_600_000;
    finishScheduledCheck(await scheduledResult(engine));
    await screen.findByRole("list", { name: replacement });
    const row = within(await findManagedSkillRow("pdf-tools"));
    expect(row.getByText(replacement)).toBeVisible();
    expect(row.getByText("Source unavailable")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Show all Skills" })
    ).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "View affected Skills" })
    ).toBeNull();
  });

  it.each([true, false])(
    "recovers Retry after an out-of-order read only for a live failure (dismissed: %s)",
    async (dismissed) => {
      await sandbox.installSkill(repository, pdfToolsFiles, []);
      vi.useFakeTimers({ toFake: ["Date"] });
      const reconnect = disconnectGitHub(sandbox);
      const engine = sandbox.launchEngine();
      const captured = gate();
      const held = gate();
      const expired = gate();
      const checkForUpdates = vi.fn<typeof engine.checkForUpdates>(
        engine.checkForUpdates
      );
      let fail = true;
      renderLoadout({
        ...engine,
        checkForUpdates,
        async getUpdateCheckState() {
          const state = await engine.getUpdateCheckState();
          if (state.interruption && fail) {
            fail = false;
            throw new Error("State unavailable");
          }
          if (state.interruption && state.kind === "waiting") {
            captured.release();
            await held.waiting;
          } else if (state.interruption) expired.release();
          return state;
        },
      });
      const user = userEvent.setup();
      await check(user);
      await screen.findByRole("alert");
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      reconnect();
      await fireEvent.focus(window);
      await captured.waiting;
      if (dismissed) await user.click(await findDismissNotification());
      await returnAfter(10_000);
      await expired.waiting;
      held.release();
      await user.tab();
      expect(screen.queryAllByRole("alert")).toHaveLength(dismissed ? 0 : 1);
      const retries = screen.queryAllByRole("button", { name: "Retry" });
      expect(retries).toHaveLength(dismissed ? 0 : 1);
      expect(retries[0]?.getAttribute("aria-disabled")).not.toBe("true");
      expect(checkForUpdates).toHaveBeenCalledTimes(1);
    }
  );

  it("reconciles a visible interruption after a manual Update and removal during a delayed refresh", async () => {
    const { commitSha } = await interruptMixedCheck();
    const engine = sandbox.launchEngine();
    const captured = gate();
    const pending = gate();
    let delay = false;
    renderLoadout({
      ...engine,
      async getUpdateCheckState() {
        const state = await engine.getUpdateCheckState();
        if (delay) {
          delay = false;
          captured.release();
          await pending.waiting;
        }
        return state;
      },
    });
    const user = userEvent.setup();
    await check(user);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/1 update available.*1 Source unavailable/);
    await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
    await fireEvent.focus(window);
    await waitFor(() =>
      expect(alert).not.toHaveTextContent(/update available/)
    );
    const row = await expandManagedSkillRow("slides");
    delay = true;
    await fireEvent.focus(window);
    await captured.waiting;
    await user.click(
      within(row).getByRole("button", { name: "Remove from Library — slides" })
    );
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Remove from Library",
      })
    );
    await waitFor(() =>
      expect(alert).toHaveTextContent("Checked 1 of 2 Skills")
    );
    pending.release();
    await nextTick();
    expect(alert).not.toHaveTextContent(/Source unavailable/);
    expect(
      screen.queryByRole("button", { name: "View affected Skills" })
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Retry" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
  });
  it("describes combined results when a week-old interrupted check finishes", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const { request } = sandbox.account;
    let offline = true;
    sandbox.account.request = async (url, init) => {
      if (offline && url.includes("/slides/branches/"))
        throw new Error("Offline");
      return request(url, init);
    };
    const engine = sandbox.launchEngine();
    await engine.setUpdateSettings({
      frequency: "manual",
      autoApplyUpdates: false,
    });
    renderLoadout(engine);
    await check(userEvent.setup());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Checked 1 of 2"
    );
    const before = sandbox.github.branchRequests.length;
    offline = false;
    sandbox.github.publish(repository, { files: revised });
    await returnAfter(7 * 86_400_000);
    await check(userEvent.setup());
    expect(await screen.findByRole("status")).toHaveTextContent(
      "No updates found across all batches."
    );
    expect(sandbox.github.branchRequests).toHaveLength(before + 1);
  });

  it("keeps inspection and Retry together when an interrupted check has mixed results", async () => {
    const { reconnect } = await interruptMixedCheck();
    const first = renderLoadout(sandbox.launchEngine());
    await check(userEvent.setup());
    const message =
      /Checked 1 of 3 Skills.*1 update available.*1 Source unavailable.*retry at/i;
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    first.unmount();
    reconnect();
    renderLoadout(sandbox.launchEngine());
    await findManagedSkillRow("slides");
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    await fireEvent.click(
      screen.getByRole("button", { name: "View affected Skills" })
    );
    expect(await screen.findByText("Source unavailable")).toBeVisible();
    expect(screen.queryByRole("listitem", { name: "pdf-tools" })).toBeNull();
    await fireEvent.click(
      screen.getByRole("button", { name: "Show all Skills" })
    );
    await returnAfter(10_000);
    await fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      /Checked 2 of 3 Skills.*1 update available.*1 Source unavailable/i
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("shows an incomplete check when a changed folder needs another request", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const reset = Math.floor(Date.now() / 1000) + 900;
    const paths = await publishChangedFolder(
      sandbox,
      repository,
      (response, requestNumber) =>
        withAllowance(response, 7 - requestNumber, reset)
    );
    renderLoadout(sandbox.launchEngine());
    await check(userEvent.setup());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /reserve five GitHub requests.*Checked 0 of 1 Skill.*retry at/i
    );
    expect(paths).toEqual([
      "/repos/acme/tools/branches/main",
      expect.stringContaining("/git/trees/"),
    ]);
  });

  it("explains when a single GitHub window cannot cover the Library", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) =>
      withAllowance(
        await request(url, init),
        5,
        Math.floor(Date.now() / 1000) + 900,
        6
      );
    const before = sandbox.github.branchRequests.length;
    renderLoadout(sandbox.launchEngine());
    await check(userEvent.setup());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /more than one GitHub allowance window.*Checked 1 of 2 Skills.*retry at/i
    );
    expect(sandbox.github.branchRequests).toHaveLength(before + 1);
  });

  it("explains the five-request reserve, then reports shared coverage on an explicit conditional retry", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(2026, 0, 1, 11, 30));
    const reset = Date.now() / 1000 + 60;
    let retrying = false;
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      const response = await request(url, init);
      if (Date.now() < reset * 1000) return withAllowance(response, 6, reset);
      return withAllowance(response, retrying ? 5 : 7, reset + 3600);
    };
    const engine = sandbox.launchEngine();
    await installTwoBranches(sandbox, engine, repository);
    const before = sandbox.github.branchRequests.length;
    renderLoadout(engine);
    const button = await screen.findByRole("button", {
      name: "Check for Updates",
    });
    await fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /reserve five GitHub requests.*Checked 0 of 3 Skills.*retry at 11:31:00/i
    );
    expect(button).toHaveAccessibleDescription(/reserve five GitHub requests/i);
    expect(button).toHaveTextContent("Check again in 1:00");
    expect(
      screen.getByRole("button", { name: "Sign in with GitHub" })
    ).toBeEnabled();
    await vi.advanceTimersByTimeAsync(60_000);
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(sandbox.github.branchRequests).toHaveLength(before);
    // Relearn exactly enough for the two branches before the user retries.
    await engine.previewSource(repository);
    retrying = true;
    await fireEvent.click(retry);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Checked 2 of 3 Skills.*retry at 12:31:00/i
      )
    );
    expect(sandbox.github.branchRequests.slice(before + 1)).toMatchObject([
      { status: 304 },
    ]);
    expect(screen.queryByText("All Skills are up to date.")).toBeNull();
  });

  it("counts down to the first eligible moment without announcing each second or checking again", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    renderLoadout(sandbox.launchEngine());
    const button = await screen.findByRole("button", {
      name: "Check for Updates",
    });
    await waitForAnnouncer();
    const messages = observeAnnouncements();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    await fireEvent.click(button);
    await screen.findByRole("status");
    expect(screen.getByText("Check again in 1:00")).toBeVisible();
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleName(/^Check again at /);
    const announcement = within(button).getByText(/^Check again at /);
    expect(button.querySelector("[aria-live]")).toBeNull();
    const spoken = announcement.textContent!;
    expect(messages).toEqual([spoken]);
    const requests = sandbox.github.branchRequests.length;
    await vi.advanceTimersByTimeAsync(1000);
    expect(button).toHaveTextContent("Check again in 0:59");
    await vi.advanceTimersByTimeAsync(58_999);
    expect(button).toHaveTextContent("Check again in 0:01");
    expect(button).toHaveAccessibleName(spoken);
    await fireEvent.click(button);
    await vi.advanceTimersByTimeAsync(1);
    expect(button).toHaveAccessibleName("Check for Updates");
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(messages).toEqual([spoken, "Check for Updates is available again."]);
    expect(sandbox.github.branchRequests).toHaveLength(requests);
  });

  it("restores a scheduled wait after restart and catches up on navigation, focus and wake", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    const first = renderLoadout(engine);
    await findManagedSkillRow("pdf-tools");
    const messages = observeAnnouncements();
    first.finishScheduledCheck(await scheduledResult(engine));
    expect(await screen.findByText("Check again in 1:00")).toBeVisible();
    expect(messages).toEqual([]);
    const requests = sandbox.github.branchRequests.length;
    first.unmount();
    vi.setSystemTime(Date.now() + 30_000);
    renderLoadout(sandbox.launchEngine());
    expect(await screen.findByText("Check again in 0:30")).toBeVisible();
    const user = userEvent.setup();
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    await user.click(nav.getByRole("button", { name: "Settings" }));
    vi.setSystemTime(Date.now() + 5_000);
    await user.click(nav.getByRole("button", { name: "Library" }));
    expect(screen.getByText("Check again in 0:25")).toBeVisible();
    await returnAfter(10_000);
    expect(screen.getByText("Check again in 0:15")).toBeVisible();
    vi.setSystemTime(Date.now() + 90_000);
    await fireEvent(document, new Event("visibilitychange"));
    const button = screen.getByRole("button", { name: "Check for Updates" });
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(sandbox.github.branchRequests).toHaveLength(requests);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps the button unavailable until the completed check's deadline arrives", async () => {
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
    const button = await screen.findByRole("button", {
      name: "Check for Updates",
    });
    await fireEvent.click(button);
    await screen.findByRole("status");
    expect(button).toHaveAttribute("aria-disabled", "true");
    await fireEvent.click(button);
    held.release();
    await screen.findByText(/^Check again in /);
    expect(screen.getByRole("status")).toBeVisible();
  });

  it("recovers a missed deadline on focus without repeating the check", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    await sandbox.launchEngine().checkForUpdates();
    const requests = sandbox.github.branchRequests.length;
    const engine = sandbox.launchEngine();
    renderLoadout({
      ...engine,
      getUpdateCheckState: vi
        .fn<typeof engine.getUpdateCheckState>(engine.getUpdateCheckState)
        .mockRejectedValueOnce(new Error("Read failed.")),
    });
    await findManagedSkillRow("pdf-tools");
    expect(screen.queryByText(/^Check again in /)).toBeNull();
    await returnAfter(15_000);
    expect(await screen.findByText("Check again in 0:45")).toBeVisible();
    expect(sandbox.github.branchRequests).toHaveLength(requests);
  });

  it("recovers Retry on focus after a failed startup read without replaying a dismissal", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const reconnect = disconnectGitHub(sandbox);
    const engine = sandbox.launchEngine();
    await expect(engine.checkForUpdates()).rejects.toThrow(
      /internet connection/
    );
    reconnect();
    renderLoadout({
      ...engine,
      getUpdateCheckState: vi
        .fn<typeof engine.getUpdateCheckState>(engine.getUpdateCheckState)
        .mockRejectedValueOnce(new Error("State unavailable")),
    });
    await findManagedSkillRow("pdf-tools");
    await verifyRetryRecovery();
  });

  it("recovers Retry on focus after a failed overview read without replaying a dismissal", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const reconnect = disconnectGitHub(sandbox);
    const engine = sandbox.launchEngine();
    let failOverview = false;
    renderLoadout({
      ...engine,
      async getLibraryOverview() {
        if (failOverview) throw new Error("Overview unavailable");
        return engine.getLibraryOverview();
      },
    });
    await findManagedSkillRow("pdf-tools");
    failOverview = true;
    await check(userEvent.setup());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Overview unavailable"
    );
    failOverview = false;
    reconnect();
    await verifyRetryRecovery();
  });

  it("does not replay a dismissed rate limit when the startup read arrives after a focus refresh", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.simulateRateLimit();
    const engine = sandbox.launchEngine();
    const held = gate();
    let first = true;
    renderLoadout({
      ...engine,
      async getUpdateCheckState() {
        const delay = first;
        first = false;
        const result = await engine.getUpdateCheckState();
        if (delay) await held.waiting;
        return result;
      },
    });
    await findManagedSkillRow("pdf-tools");
    await fireEvent(window, new Event("focus"));
    const user = userEvent.setup();
    await check(user);
    await user.click(await findDismissNotification());
    expect(screen.queryByRole("alert")).toBeNull();
    held.release();
    await user.tab();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps a newer countdown when a delayed focus read returns idle", async () => {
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
    await findManagedSkillRow("pdf-tools");
    delay = true;
    await fireEvent(window, new Event("focus"));
    await captured.waiting;
    await check(userEvent.setup());
    await screen.findByRole("status");
    held.release();
    await held.waiting;
    await nextTick();
    expect(
      screen.getByRole("button", { name: /^Check again at / })
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("retires a deferred Skill Update Check warning when a scheduled check resolves it behind a Targets dialog", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
    sandbox.github.publish(repository, { files: pdfToolsFiles, private: true });
    let now = 0;
    const engine = sandbox.launchEngine(undefined, () => now);
    const held = gate();
    const { finishScheduledCheck } = renderLoadout({
      ...engine,
      async checkForUpdates() {
        const result = await engine.checkForUpdates();
        await held.waiting;
        return result;
      },
    });
    const user = userEvent.setup();
    const row = within(await expandManagedSkillRow("pdf-tools"));
    await check(user);
    await user.click(screen.getByRole("button", { name: "AI Tools" }));
    await user.click(
      await screen.findByRole("switch", { name: "Manage Skills for Cursor" })
    );
    await screen.findByRole("alertdialog");
    const messages = observeAnnouncements();
    held.release();
    await row.findByText("Source unavailable");
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();

    sandbox.github.publish(repository, { files: pdfToolsFiles });
    now += 24 * 3_600_000;
    finishScheduledCheck(await scheduledResult(engine));
    await waitFor(() =>
      expect(row.queryByText("Source unavailable")).toBeNull()
    );
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    expect(messages).toEqual([]);
  });

  it("shows one manual result when a scheduled check finishes behind a confirmation", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const initial = sandbox.github.branchRequests.length;
    const { user, scheduled, dialog, remove } =
      await joinCheckAndOpenConfirmation();
    await scheduled;
    expect(dialog).toBeVisible();
    expect(screen.queryByText("All Skills are up to date.")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "All Skills are up to date."
    );
    expect(remove).toHaveFocus();
    expect(sandbox.github.branchRequests).toHaveLength(initial + 1);
  });

  it("dismisses a GitHub wait on Escape and explains it again on fresh focus or hover", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.simulateRateLimit(3600);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await check(user);
    const tip = await screen.findByRole("tooltip");
    const button = screen.getByRole("button", { name: /^Check again at/ });
    await user.keyboard("{Escape}");
    expect(button).toHaveFocus();
    expect(tip).not.toBeVisible();
    expect(button).toHaveAccessibleDescription(/GitHub.*rate limit/i);
    await user.tab();
    await user.tab({ shift: true });
    expect(button).toHaveFocus();
    expect(tip).toBeVisible();

    const search = screen.getByRole("searchbox");
    await user.click(search);
    await user.hover(button);
    await user.keyboard("{Escape}");
    expect(search).toHaveFocus();
    expect(tip).not.toBeVisible();
    await user.unhover(button);
    await user.hover(button);
    expect(tip).toBeVisible();
    const signIn = screen.getByRole("button", { name: "Sign in with GitHub" });
    signIn.focus();
    await user.keyboard("{Escape}");
    expect(tip).not.toBeVisible();
    expect(signIn).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(signIn).not.toBeInTheDocument();
  });

  it("forgets a denied Library sign-in when the user leaves Settings", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.simulateRateLimit(3600);
    sandbox.account.replies.push({ error: "access_denied" });
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    renderLoadout(sandbox.launchEngine());
    await clickButton("Check for Updates");
    await clickButton("Sign in with GitHub");
    await screen.findByText("WDJB-MJHT");
    await vi.advanceTimersByTimeAsync(5000);
    await screen.findByText(/GitHub sign-in was denied/);
    await clickButton("Library");
    await fireEvent.click(await findDismissNotification());
    await clickButton("Settings");
    await clickButton("Sign in with GitHub");
    await screen.findByText("WDJB-MJHT");
    await vi.advanceTimersByTimeAsync(5000);
    await screen.findByText("Signed in as @octocat");
    expect(
      screen.queryByRole("button", { name: "Return to Library" })
    ).toBeNull();
  });

  it("explains a long anonymous wait and offers explicit Retry after signing in through Settings", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const { request } = sandbox.account;
    let attempts = 0;
    sandbox.account.request = async (url, init) => {
      if (url.includes("/branches/") && ++attempts === 1)
        return new Response(null, {
          status: 429,
          headers: { "Retry-After": "3600" },
        });
      return request(url, init);
    };
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(2026, 0, 1, 11, 30));
    const engine = sandbox.launchEngine();
    renderLoadout(engine);
    const button = await screen.findByRole("button", {
      name: "Check for Updates",
    });
    await fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /rate limit.*Checked 0 of 1 Skill.*retry at 12:30:00/i
    );
    expect(button).toHaveTextContent("Check again in 60:00");
    expect(button).toHaveAccessibleDescription(/GitHub.*rate limit/i);
    const signIn = await screen.findByRole("button", {
      name: "Sign in with GitHub",
    });
    await fireEvent.click(signIn);
    expect(await screen.findByText("WDJB-MJHT")).toBeVisible();
    expect(screen.getByRole("heading", { name: "GitHub" })).toHaveFocus();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await screen.findByText("Signed in as @octocat")).toBeVisible();
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(retry).not.toHaveAttribute("aria-disabled", "true");
    expect(
      screen.queryByRole("button", { name: "Sign in with GitHub" })
    ).toBeNull();
    expect(screen.getByRole("alert")).not.toHaveTextContent(/12:30:00/);
    expect(attempts).toBe(1);
    await clickButton("Return to Library");
    expect(
      await screen.findByRole("heading", { name: "Library" })
    ).toHaveFocus();
    expect(attempts).toBe(1);
    await fireEvent.click(retry);
    expect(await screen.findByText("All Skills are up to date.")).toBeVisible();
    expect(attempts).toBe(2);
  });

  it("offers one explicit Retry after each network interruption, then restores the usual cooldown", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    let attempts = 0;
    const { request } = sandbox.account;
    sandbox.account.request = (url, init) => {
      if (url.includes("/branches/") && ++attempts <= 2)
        return Promise.reject(new Error("Offline"));
      return request(url, init);
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 0, 1, 11, 29, 50));
    const engine = sandbox.launchEngine();
    await engine.setUpdateSettings({
      frequency: "manual",
      autoApplyUpdates: true,
    });
    renderLoadout(engine);
    await check(userEvent.setup());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      /internet connection.*Checked 0 of 1 Skill.*retry at 11:30:00/i
    );
    const retry = await screen.findByRole("button", { name: "Retry" });
    const messages = observeAnnouncements();
    await returnAfter(9999);
    expect(retry).toHaveAttribute("aria-disabled", "true");
    await returnAfter(1);
    expect(retry).not.toHaveAttribute("aria-disabled", "true");
    expect(alert).toHaveTextContent(/you can retry now/i);
    expect(messages).toEqual([]);
    expect(attempts).toBe(1);
    retry.focus();
    await userEvent.setup().keyboard("{Enter}");
    expect(alert).toBeVisible();
    await waitFor(() => expect(alert).toHaveTextContent(/retry at 11:30:10/i));
    expect(retry).toHaveFocus();
    expect(retry).toHaveAttribute("aria-disabled", "true");
    await returnAfter(10_000);
    expect(attempts).toBe(2);
    await Promise.all([fireEvent.click(retry), fireEvent.click(retry)]);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "All Skills are up to date."
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(await screen.findByText("Check again in 1:00")).toBeVisible();
    expect(attempts).toBe(3);
    expect(await findDismissNotification()).toHaveFocus();
  });

  it("announces the end of a manual wait if the retry toast was dismissed", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    disconnectGitHub(sandbox);
    vi.useFakeTimers({
      toFake: ["Date", "requestAnimationFrame", "cancelAnimationFrame"],
    });
    renderLoadout(sandbox.launchEngine());
    const user = userEvent.setup();
    await check(user);
    await screen.findByRole("alert");
    await user.click(
      screen.getByRole("button", { name: /^Dismiss notification/ })
    );
    await vi.advanceTimersByTimeAsync(40);
    const messages = observeAnnouncements();
    await returnAfter(10_000);
    expect(messages).toEqual(["Check for Updates is available again."]);
  });

  it("does not announce availability if the Library emptied during cooldown", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    renderLoadout(sandbox.launchEngine());
    const user = userEvent.setup();
    const row = await expandManagedSkillRow("pdf-tools");
    await check(user);
    await screen.findByRole("status");
    await user.click(
      within(row).getByRole("button", { name: /^Remove from Library/ })
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Remove from Library",
      })
    );
    await screen.findByText("Get started with Skills");
    const messages = observeAnnouncements();
    await returnAfter(60_000);
    expect(
      screen.getByRole("button", { name: "Check for Updates" })
    ).toBeDisabled();
    expect(messages).toEqual([]);
  });

  it("restores a manual interruption across restart without retrying on expiry, dismissal or focus", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish(repository, { files: revised });
    vi.useFakeTimers({ toFake: ["Date"] });
    const reconnect = disconnectGitHub(sandbox);
    const engine = sandbox.launchEngine();
    await engine.setUpdateSettings({ frequency: "6h", autoApplyUpdates: true });
    const first = renderLoadout(engine);
    await check(userEvent.setup());
    await screen.findByRole("alert");
    first.unmount();
    reconnect();
    const requests = sandbox.github.branchRequests.length;
    vi.setSystemTime(Date.now() + 5000);
    const reopened = sandbox.launchEngine();
    const held = gate();
    const captured = gate();
    let delay = true;
    renderLoadout({
      ...reopened,
      async getUpdateCheckState() {
        const state = await reopened.getUpdateCheckState();
        if (delay) {
          delay = false;
          captured.release();
          await held.waiting;
        }
        return state;
      },
    });
    await captured.waiting;
    await findManagedSkillRow("pdf-tools");
    await fireEvent(window, new Event("focus"));
    expect(await screen.findByText("Check again in 0:05")).toBeVisible();
    held.release();
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(retry).toHaveAttribute("aria-disabled", "true");
    await returnAfter(5000);
    expect(retry).not.toHaveAttribute("aria-disabled", "true");
    await fireEvent.click(await findDismissNotification());
    await returnAfter(15 * 60_000);
    expect(await reopened.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sandbox.github.branchRequests).toHaveLength(requests);
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("shows the shared failure once as a manual check error", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const branch = delayBranchResponse(sandbox);
    sandbox.github.simulateRateLimit();
    const engine = sandbox.launchEngine();
    renderLoadout(engine);
    const scheduled = engine.checkForUpdatesIfDue();
    await branch.started;
    await check(userEvent.setup());
    branch.release();
    await expect(scheduled).rejects.toThrow(/rate limit/);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /rate limit.*Checked 0 of 1 Skill.*retry at/i
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("doesn't advertise an update removed with its Skill before the confirmation closes", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish(repository, { files: revised });
    const { user, scheduled, dialog } = await joinCheckAndOpenConfirmation();
    await scheduled;
    await user.click(
      within(dialog).getByRole("button", { name: "Remove from Library" })
    );
    await screen.findByText("Get started with Skills");
    await expectToast("Update check finished.");
    expect(screen.queryByText("1 update available.")).toBeNull();
  });

  it.each(["completed", "limited"])(
    "keeps the joined check's automatic changes through a %s scheduled check behind a confirmation",
    async (outcome) => {
      await sandbox.installSkill(repository, pdfToolsFiles, []);
      sandbox.github.publish(repository, { files: revised });
      await sandbox
        .launchEngine()
        .setUpdateSettings({ frequency: "daily", autoApplyUpdates: true });
      vi.useFakeTimers({ toFake: ["Date"] });
      const { user, engine, scheduled, finishScheduledCheck, dialog, remove } =
        await joinCheckAndOpenConfirmation();
      await scheduled;
      vi.setSystemTime(Date.now() + 24 * 3_600_000);
      if (outcome === "limited") sandbox.github.simulateRateLimit();
      finishScheduledCheck(
        await scheduledResult(engine).catch((error: Error) => ({
          kind: "error" as const,
          message: error.message,
        }))
      );
      expect(screen.queryByRole("status")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(
        await screen.findByRole(outcome === "limited" ? "alert" : "status")
      ).toHaveTextContent("1 Skill updated automatically.");
      expect(screen.getByText("Updated instructions.")).toBeVisible();
      expect(remove).toHaveFocus();
    }
  );

  it.each(["background", "skipped"] as const)(
    "keeps a deferred automatic result after a %s tray result",
    async (source) => {
      await sandbox.installSkill(repository, pdfToolsFiles, []);
      sandbox.github.publish(repository, { files: revised });
      await sandbox
        .launchEngine()
        .setUpdateSettings({ frequency: "daily", autoApplyUpdates: true });
      const { user, scheduled, finishScheduledCheck, dialog } =
        await joinCheckAndOpenConfirmation();
      await scheduled;
      await screen.findByRole("button", { name: /Check again/ });
      finishScheduledCheck(
        source === "background"
          ? { kind: "background" }
          : { kind: "manual", result: { kind: "skipped" } }
      );
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await expectToast("1 Skill updated automatically.");
      expect(screen.queryByText(/No check ran/)).toBeNull();
    }
  );

  it("replaces a queued all-clear when the next scheduled check fails", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const { user, engine, scheduled, finishScheduledCheck, dialog, remove } =
      await joinCheckAndOpenConfirmation();
    await scheduled;
    vi.setSystemTime(Date.now() + 24 * 3_600_000);
    sandbox.github.simulateRateLimit();
    await expect(engine.checkForUpdatesIfDue()).rejects.toThrow(/rate limit/);
    finishScheduledCheck({
      kind: "error",
      message: "GitHub's rate limit has been reached.",
    });
    await nextTick();
    expect(dialog).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /rate limit.*Checked 0 of 1 Skill.*retry at/i
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(remove).toHaveFocus();
  });

  it.each([
    { changed: false, expected: "All Skills are up to date." },
    { changed: true, expected: "1 update available." },
  ])(
    "shows only '$expected' after scheduled retries behind a confirmation",
    async ({ changed, expected }) => {
      await sandbox.installSkill(repository, pdfToolsFiles, []);
      let now = 0;
      const retry = 15 * 60_000;
      const { request } = sandbox.account;
      let branches = 0;
      sandbox.account.request = (url, init) => {
        if (url.includes("/branches/")) {
          branches++;
          if (now < 2 * retry)
            return Promise.resolve(new Response(null, { status: 503 }));
        }
        return request(url, init);
      };
      const { user, engine, scheduled, finishScheduledCheck, dialog, remove } =
        await joinCheckAndOpenConfirmation(() => now);
      await expect(scheduled).rejects.toThrow(/503/);
      now += retry;
      await expect(engine.checkForUpdatesIfDue()).rejects.toThrow(/503/);
      finishScheduledCheck({ kind: "error", message: "HTTP 503" });
      await nextTick();
      expect(dialog).toBeVisible();
      expect(screen.queryByRole("alert")).toBeNull();
      if (changed) sandbox.github.publish(repository, { files: revised });
      now += retry;
      finishScheduledCheck(await scheduledResult(engine));
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(await screen.findByText(expected)).toBeVisible();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("status")).toHaveTextContent(expected);
      expect(
        screen.queryAllByRole("button", { name: "Update pdf-tools" })
      ).toHaveLength(changed ? 1 : 0);
      expect(remove).toHaveFocus();
      expect(branches).toBe(3);
    }
  );

  it("refreshes a stale Library without reporting success when there was nothing to check", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    renderLoadout(engine);
    await findManagedSkillRow("pdf-tools");
    await engine.removeSkillFromLibrary("pdf-tools");
    await check(userEvent.setup());
    expect(await screen.findByText("Get started with Skills")).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("disables Check for Updates when the Library is empty", async () => {
    renderLoadout(sandbox.launchEngine());
    await screen.findByText("Get started with Skills");
    expect(
      screen.getByRole("button", { name: "Check for Updates" })
    ).toBeDisabled();
  });

  it("offers one Update action on a collapsed Skill during cooldown and keeps its Target coverage", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
    sandbox.github.publish(repository, { files: revised });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await check(user);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "1 update available."
    );
    const row = within(await findManagedSkillRow("pdf-tools"));
    const update = await row.findByRole("button", { name: "Update pdf-tools" });
    expect(update).toHaveAccessibleDescription("Update available");
    expect(update).toHaveTextContent(/^Update$/);
    expect(row.queryByText("Update available")).toBeNull();
    const cooldown = screen.getByRole("button", { name: /^Check again at / });
    expect(cooldown).toHaveTextContent(/Check again in [01]:\d\d/);
    expect(cooldown).toHaveAttribute("aria-disabled", "true");
    expect(row.getByText("1/1 AI tool")).toBeVisible();
    await user.click(update);
    await waitFor(() => expect(update).not.toBeInTheDocument());
    await expectToast("Updated pdf-tools in your Library.");
    expect(row.getByText("1/1 AI tool")).toBeVisible();
    expect(
      row.getByRole("button", { name: "Expand pdf-tools", expanded: false })
    ).toHaveFocus();
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      revised
    );
    await expandManagedSkillRow("pdf-tools");
    expect(row.getByText("Updated instructions.")).toBeVisible();
  });

  it("counts three automatic Library updates once each while preserving a Modified copy", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
    const edited = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      notes: "mine",
    });
    sandbox.github.publish(repository, { files: revised });
    for (const name of ["slides", "charts"]) {
      await sandbox.installSkill(
        `acme/${name}`,
        {
          "SKILL.md": skillMarkdown(`name: ${name}\ndescription: Original.`),
        },
        []
      );
      sandbox.github.publish(`acme/${name}`, {
        files: {
          "SKILL.md": skillMarkdown(
            `name: ${name}\ndescription: Revised ${name}.`
          ),
        },
      });
    }
    const engine = sandbox.launchEngine();
    await engine.setUpdateSettings({
      frequency: "manual",
      autoApplyUpdates: true,
    });
    renderLoadout(engine);
    await check(userEvent.setup());
    expect(await screen.findByRole("status")).toHaveTextContent(
      "3 Skills updated automatically."
    );
    expect(screen.queryByText("Update")).toBeNull();
    expect(await engine.listLibrarySkills()).toMatchObject([
      { description: "Revised charts." },
      {
        description: "Updated instructions.",
        activeTargets: [{ copy: "modified" }],
      },
      { description: "Revised slides." },
    ]);
    expect(await filesIn(edited)).toEqual({ ...pdfToolsFiles, notes: "mine" });
  });

  it("announces a manual result in Notifications after an open confirmation closes", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const pending = renderWithDelayedCheckResult();
    const user = userEvent.setup();
    await check(user);
    const row = await expandManagedSkillRow("pdf-tools");
    const trigger = within(row).getByRole("button", {
      name: "Remove from Library — pdf-tools",
    });
    await user.click(trigger);
    const dialog = await screen.findByRole("alertdialog");
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    cancel.focus();
    pending.release();
    await pending.waiting;
    expect(cancel).toHaveFocus();
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    await user.click(cancel);
    await screen.findByText("All Skills are up to date.");
    const notifications = screen.getByRole("region", { name: "Notifications" });
    expect(within(notifications).getByRole("status")).toHaveTextContent(
      "All Skills are up to date."
    );
    expect(trigger).toHaveFocus();
  });

  it("keeps confirmation open and shows only the latest scheduled result after cancellation", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const user = userEvent.setup();
    const engine = sandbox.launchEngine();
    const { finishScheduledCheck } = renderLoadout(engine);
    const row = await expandManagedSkillRow("pdf-tools");
    const trigger = within(row).getByRole("button", {
      name: "Remove from Library — pdf-tools",
    });
    await user.click(trigger);
    const dialog = await screen.findByRole("alertdialog");
    finishScheduledCheck({ kind: "error", message: "Offline." });
    sandbox.github.publish(repository, { files: revised });
    finishScheduledCheck(await scheduledResult(engine));
    await nextTick();
    expect(dialog).toBeVisible();
    expect(screen.queryByText(/Checking for updates/)).toBeNull();
    expect(screen.queryByText("Update")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(
      await screen.findByRole("button", { name: "Update pdf-tools" })
    ).toBeVisible();
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("updates an outstanding Retry after a scheduled failure and clears it on partial recovery", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 0, 1, 11, 29, 50));
    const reconnect = disconnectGitHub(sandbox);
    const engine = sandbox.launchEngine();
    await engine.setUpdateSettings({
      frequency: "6h",
      autoApplyUpdates: false,
    });
    const { finishScheduledCheck } = renderLoadout(engine);
    await check(userEvent.setup());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/retry at 11:30:00/i);
    vi.setSystemTime(Date.now() + 6 * 3_600_000);
    await expect(engine.checkForUpdatesIfDue()).rejects.toThrow(
      /internet connection/
    );
    finishScheduledCheck({
      kind: "error",
      message: "GitHub couldn't be reached.",
    });
    await waitFor(() =>
      expect(alert).toHaveTextContent(/retry at (5|17):30:00/i)
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    reconnect();
    await expandManagedSkillRow("slides");
    sandbox.github.publish("acme/slides", {
      files: slidesFiles,
      private: true,
    });
    vi.setSystemTime(Date.now() + 15 * 60_000);
    finishScheduledCheck(await scheduledResult(engine));
    await screen.findByText("Source unavailable");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("shows a scheduled check error and replaces it with results after recovery", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const { finishScheduledCheck } = renderLoadout(engine);
    await findManagedSkillRow("pdf-tools");
    finishScheduledCheck({
      kind: "error",
      message: "GitHub couldn't be reached.",
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Automatic update check failed: GitHub couldn't be reached."
    );
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    sandbox.github.publish(repository, { files: revised });
    finishScheduledCheck(await scheduledResult(engine));
    expect(
      await screen.findByRole("button", { name: "Update pdf-tools" })
    ).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
  });

  it("clears a scheduled refresh error when a later check reloads the Library", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    let fail = false;
    const { finishScheduledCheck } = renderLoadout({
      ...engine,
      async getLibraryOverview() {
        if (fail) throw new Error("Read failed.");
        return engine.getLibraryOverview();
      },
    });
    const row = await findManagedSkillRow("pdf-tools");
    fail = true;
    finishScheduledCheck(await scheduledResult(engine));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't refresh your Library: Read failed."
    );
    fail = false;
    await returnAfter(60_000);
    await check(userEvent.setup());
    await screen.findByText("All Skills are up to date.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(row).toBeVisible();
  });

  it("clears resolved check errors across manual and scheduled checks", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    const user = userEvent.setup();
    let offline = false;
    const { finishScheduledCheck } = renderLoadout({
      ...engine,
      async checkForUpdates() {
        if (offline) throw new Error("Offline.");
        return engine.checkForUpdates();
      },
    });
    await findManagedSkillRow("pdf-tools");
    finishScheduledCheck({ kind: "error", message: "Offline." });
    await screen.findByRole("alert");
    await check(user);
    await screen.findByText("All Skills are up to date.");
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
    expect(screen.queryByText("All Skills are up to date.")).toBeNull();
  });

  it("avoids an all-clear for a Skill added while a manual check runs", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    const pending = renderWithDelayedCheckResult();
    const user = userEvent.setup();
    await check(user);
    await findSkill(user, "acme/slides");
    await reviewInstallation(user);
    await user.click(
      await screen.findByRole("button", { name: "Add to Library" })
    );
    await findManagedSkillRow("slides");
    pending.release();
    await expectToast("Update check finished.");
    expect(screen.queryByText("All Skills are up to date.")).toBeNull();
  });

  it("keeps a fast check quiet through a slow refresh and preserves edits made during the read", async () => {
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
    const row = await expandManagedSkillRow("pdf-tools");
    const search = screen.getByRole("searchbox");
    await user.type(search, "pdf");
    const button = screen.getByRole("button", { name: "Check for Updates" });
    vi.useFakeTimers();
    await fireEvent.click(button);
    await captured.waiting;
    await vi.advanceTimersByTimeAsync(500);
    expect(button).toHaveTextContent("Check again in 1:00");
    expect(button).toHaveAttribute("aria-disabled", "true");
    vi.useRealTimers();
    expect(screen.getByRole("button", { name: "Add Skill" })).toBeEnabled();
    const toggle = within(row).getByRole("switch", {
      name: "Cursor — pdf-tools",
    });
    expect(toggle).toBeEnabled();
    await user.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
    search.focus();
    refresh.release();
    await screen.findByText("All Skills are up to date.");
    expect(search).toHaveFocus();
    expect(search).toHaveValue("pdf");
    expect(toggle).toBeVisible();
    expect(toggle).toBeChecked();
    expect(button).toHaveAttribute("aria-disabled", "true");
  });

  it("keeps the last good rows if a result refresh fails and replaces the error on recovery", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const engine = sandbox.launchEngine();
    let fail = false;
    const user = userEvent.setup();
    renderLoadout({
      ...engine,
      async getLibraryOverview() {
        if (fail) throw new Error("Read failed.");
        return engine.getLibraryOverview();
      },
    });
    const row = await expandManagedSkillRow("pdf-tools");
    fail = true;
    await check(user);
    const notifications = within(
      await screen.findByRole("region", { name: "Notifications" })
    );
    expect(await notifications.findByRole("alert")).toHaveTextContent(
      "Read failed."
    );
    expect(
      within(row).getByRole("button", { name: "Collapse pdf-tools" })
    ).toBeEnabled();
    fail = false;
    await returnAfter(60_000);
    await check(user);
    await notifications.findByText("All Skills are up to date.");
    expect(notifications.queryByRole("alert")).toBeNull();
  });

  it("allows local toggles while the Source is still responding", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const branch = delayBranchResponse(sandbox);
    const engine = sandbox.launchEngine();
    const user = userEvent.setup();
    const request = vi.fn<typeof engine.checkForUpdates>(
      engine.checkForUpdates
    );
    vi.useFakeTimers();
    renderLoadout({ ...engine, checkForUpdates: request });
    const button = await screen.findByRole("button", {
      name: "Check for Updates",
    });
    await fireEvent.click(button);
    expect(button).toHaveAttribute("aria-disabled", "true");
    button.click();
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(199);
    expect(button).toHaveAccessibleName("Check for Updates");
    expect(screen.queryByText(/Checking for updates/)).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(button).toHaveAccessibleName("Checking…");
    expect(politeRegion()).toHaveTextContent("Checking for updates…");
    vi.useRealTimers();
    await branch.started;
    await expandManagedSkillRow("pdf-tools");
    await user.click(
      screen.getByRole("switch", { name: "Cursor — pdf-tools" })
    );
    expect(
      await screen.findByRole("switch", {
        name: "Cursor — pdf-tools",
        checked: true,
      })
    ).toBeEnabled();
    branch.release();
    expect(await screen.findByText("All Skills are up to date.")).toBeVisible();
    expect(
      screen.getByRole("switch", { name: "Cursor — pdf-tools" })
    ).toBeChecked();
  });
  it.each([
    { autoApplyUpdates: true, outcome: "1 Skill updated automatically." },
    { autoApplyUpdates: false, outcome: "1 update available." },
  ])(
    "combines '$outcome' with both failed Skills in one persistent warning",
    async ({ autoApplyUpdates, outcome }) => {
      await sandbox.installSkill(repository, pdfToolsFiles, []);
      sandbox.github.publish(repository, { files: revised });
      const engine = sandbox.launchEngine();
      await engine.setUpdateSettings({ frequency: "manual", autoApplyUpdates });
      const shared = "acme/decks";
      sandbox.github.publish(shared, {
        files: {
          "slides/SKILL.md": slidesFiles["SKILL.md"],
          "charts/SKILL.md": skillMarkdown(
            "name: charts\ndescription: Make charts."
          ),
        },
      });
      const { skills } = await engine.previewSource(shared);
      await engine.installSkills(
        skills.map(({ source }) => ({ source, targetIds: [] }))
      );
      sandbox.github.publish(shared, { files: { readme: "Moved." } });
      renderLoadout(engine);
      const button = await screen.findByRole("button", {
        name: "Check for Updates",
      });
      vi.useFakeTimers();
      await fireEvent.click(button);
      const warning = await vi.waitFor(() => screen.getByRole("status"), {
        timeout: 4000,
      });
      expect(warning).toHaveTextContent(
        `Checked 1 of 3 Skills. ${outcome} 2 Sources unavailable.`
      );
      await vi.advanceTimersByTimeAsync(5000);
      expect(warning).toBeVisible();
      vi.useRealTimers();
      expect(screen.queryByRole("alert")).toBeNull();
      await expandManagedSkillRow("slides");
      expect(screen.getByText(/no folder at slides/)).toBeVisible();
      await expandManagedSkillRow("charts");
      expect(screen.getByText(/no folder at charts/)).toBeVisible();
      const row = within(await expandManagedSkillRow("pdf-tools"));
      expect(row.queryAllByText("Updated instructions.")).toHaveLength(
        autoApplyUpdates ? 1 : 0
      );
      expect(
        row.queryAllByRole("button", { name: "Update pdf-tools" })
      ).toHaveLength(autoApplyUpdates ? 0 : 1);
    }
  );

  it("stays silent when a scheduled check resolves the last inspected failure", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish(repository, { files: pdfToolsFiles, private: true });
    let now = 0;
    const engine = sandbox.launchEngine(undefined, () => now);
    const { finishScheduledCheck } = renderLoadout(engine);
    const user = userEvent.setup();
    await check(user);
    await user.click(
      await screen.findByRole("button", { name: "View affected Skills" })
    );
    const showAll = screen.getByRole("button", { name: "Show all Skills" });
    const messages = observeAnnouncements();
    sandbox.github.publish(repository, { files: pdfToolsFiles });
    now += 24 * 3_600_000;
    finishScheduledCheck(await scheduledResult(engine));
    await waitFor(() => expect(showAll).not.toBeInTheDocument());
    expect(messages).toEqual([]);
  });

  it("updates a warning after partial scheduled recovery and clears it after removal behind a dialog", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    sandbox.github.publish(repository, { files: pdfToolsFiles, private: true });
    sandbox.github.publish("acme/slides", {
      files: slidesFiles,
      private: true,
    });
    let now = 0;
    const engine = sandbox.launchEngine(undefined, () => now);
    const { finishScheduledCheck } = renderLoadout(engine);
    const user = userEvent.setup();
    await check(user);
    await screen.findByText("Checked 0 of 2 Skills. 2 Sources unavailable.");
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    now += 24 * 3_600_000;
    finishScheduledCheck(await scheduledResult(engine));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Checked 1 of 2 Skills. 1 Source unavailable."
      )
    );
    const recovered = within(await expandManagedSkillRow("slides"));
    expect(recovered.queryByText("Source unavailable")).toBeNull();
    const row = within(await expandManagedSkillRow("pdf-tools"));
    expect(row.getByText("Source unavailable")).toBeVisible();
    await user.click(
      row.getByRole("button", { name: "Remove from Library — pdf-tools" })
    );
    const dialog = await screen.findByRole("alertdialog");
    now += 24 * 3_600_000;
    finishScheduledCheck(await scheduledResult(engine));
    await user.click(
      within(dialog).getByRole("button", { name: "Remove from Library" })
    );
    await waitFor(() =>
      expect(screen.queryByText(/1 Source unavailable\./)).toBeNull()
    );
    await expectToast("Removed pdf-tools from your Library.");
    expect(screen.queryByText("Source unavailable")).toBeNull();
    expect(await findManagedSkillRow("slides")).toBeVisible();
  });

  it("explains a missing Source folder, then clears the warning on recovery", async () => {
    await sandbox.installSkill(
      repository,
      { "stable/SKILL.md": pdfToolsFiles["SKILL.md"] },
      []
    );
    sandbox.github.publish(repository, { files: pdfToolsFiles });
    const user = userEvent.setup();
    let now = Date.now();
    renderLoadout(sandbox.launchEngine(undefined, () => now));
    await check(user);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Checked 0 of 1 Skill. 1 Source unavailable."
    );
    await expandManagedSkillRow("pdf-tools");
    expect(await screen.findByText("Source unavailable")).toBeVisible();
    expect(screen.getByText(/no folder at stable/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Update All" })).toBeNull();
    sandbox.github.publish(repository, {
      files: { "stable/SKILL.md": pdfToolsFiles["SKILL.md"] },
    });
    now += 60_000;
    await check(user);
    expect(await screen.findByText("All Skills are up to date.")).toBeVisible();
    expect(screen.queryByText("Source unavailable")).toBeNull();
    expect(screen.queryByText(/1 Source unavailable/)).toBeNull();
  });

  it("shows the limit learned while adding a Skill as soon as the Library returns", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findManagedSkillRow("pdf-tools");
    sandbox.github.simulateRateLimit(3600);
    await user.click(screen.getByRole("button", { name: "Add Skill" }));
    await user.type(
      screen.getByRole("textbox", { name: "GitHub repository" }),
      repository
    );
    await user.click(screen.getByRole("button", { name: "Find Skill" }));
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      await screen.findByRole("button", { name: /^Check again at/ })
    ).toHaveAccessibleDescription(/GitHub.*rate limit/i);
  });

  it.each(["offline", "rate limit"])(
    "shows an actionable %s message for checks and Add Skill while local toggles work",
    async (problem) => {
      await sandbox.enableTargets("cursor");
      await sandbox.installSkill(repository, pdfToolsFiles, []);
      if (problem === "offline") await sandbox.github.close();
      else sandbox.github.simulateRateLimit();
      const user = userEvent.setup();
      renderLoadout(sandbox.launchEngine());
      await check(user);
      const [checkReason, addReason] =
        problem === "offline"
          ? ([/internet connection/i, /internet connection/i] as const)
          : ([
              /rate limit.*retry at/i,
              /rate limit.*sign in with GitHub in Settings for higher rate limits/i,
            ] as const);
      expect(await screen.findByRole("alert")).toHaveTextContent(checkReason);
      expect(screen.queryByText("Source unavailable")).toBeNull();
      await expandManagedSkillRow("pdf-tools");
      await user.click(
        screen.getByRole("switch", { name: "Cursor — pdf-tools" })
      );
      expect(
        await screen.findByRole("switch", {
          name: "Cursor — pdf-tools",
          checked: true,
        })
      ).toBeEnabled();
      await user.click(screen.getByRole("button", { name: "Add Skill" }));
      await user.type(
        screen.getByRole("textbox", { name: "GitHub repository" }),
        repository
      );
      await user.click(screen.getByRole("button", { name: "Find Skill" }));
      expect(
        await within(screen.getByRole("main")).findByRole("alert")
      ).toHaveTextContent(addReason);
    }
  );
  it("asks about each Modified copy before Update All, then skips or overwrites only that copy", async () => {
    await sandbox.enableTargets("cursor", "claude-code");
    await sandbox.installSkill(repository, pdfToolsFiles, [
      "cursor",
      "claude-code",
    ]);
    await sandbox.installSkill(
      "acme/other",
      { "SKILL.md": skillMarkdown("name: other\ndescription: Original.") },
      []
    );
    sandbox.github.publish(repository, { files: revised });
    sandbox.github.publish("acme/other", {
      files: {
        "SKILL.md": skillMarkdown("name: other\ndescription: Also updated."),
      },
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await check(user);
    const updateAll = await screen.findByRole("button", { name: "Update All" });
    const { cursor, claude } = await sandbox.modifyBothCopies("pdf-tools");
    await expandManagedSkillRow("pdf-tools");
    await expandManagedSkillRow("other");
    await user.click(updateAll);
    const first = await screen.findByRole("alertdialog", {
      name: /Claude Code.*pdf-tools/,
    });
    await user.click(within(first).getByRole("button", { name: "Overwrite" }));
    const second = await screen.findByRole("alertdialog", {
      name: /Cursor.*pdf-tools/,
    });
    expect(await filesIn(claude)).toEqual({
      ...pdfToolsFiles,
      local: "also mine",
    });
    await user.click(within(second).getByRole("button", { name: "Skip" }));
    expect(await screen.findByText("Updated instructions.")).toBeVisible();
    await expectToast("Updated 2 Skills in your Library.");
    expect(screen.getByText("Also updated.")).toBeVisible();
    expect(
      within(
        screen.getByRole("group", { name: "pdf-tools in Cursor" })
      ).getByRole("button", { name: "Discard changes to pdf-tools in Cursor" })
    ).toBeVisible();
    expect(await filesIn(cursor)).toEqual({ ...pdfToolsFiles, local: "mine" });
    expect(await filesIn(claude)).toEqual(revised);
    expect(screen.queryByText("Update")).toBeNull();
  });
  it("opens the comparison in the browser and updates just the selected Skill", async () => {
    await sandbox.enableTargets("cursor");
    const installed = await sandbox.installSkill(repository, pdfToolsFiles, [
      "cursor",
    ]);
    const { commitSha } = sandbox.github.publish(repository, {
      files: revised,
    });
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await check(user);
    const row = within(
      await screen.findByRole("listitem", { name: "pdf-tools" })
    );
    const update = await row.findByRole("button", { name: "Update pdf-tools" });
    expect(update).toBeVisible();
    expect(
      row.queryByRole("link", {
        name: "View changes for pdf-tools (opens in browser)",
      })
    ).toBeNull();
    await expandManagedSkillRow("pdf-tools");
    await user.click(
      row.getByRole("link", {
        name: "View changes for pdf-tools (opens in browser)",
      })
    );
    await waitFor(() =>
      expect(sandbox.openedUrls).toEqual([
        `https://github.com/acme/tools/compare/${installed.source.commitSha}...${commitSha}`,
      ])
    );
    const folder = await sandbox.seedTargetFolder("cursor", "pdf-tools", {
      local: "my changes",
    });
    await user.click(update);
    const prompt = await screen.findByRole("alertdialog", {
      name: /Cursor.*pdf-tools/,
    });
    await user.click(within(prompt).getByRole("button", { name: "Cancel" }));
    expect(await filesIn(folder)).toEqual({
      ...pdfToolsFiles,
      local: "my changes",
    });
    expect(update).toHaveFocus();
    await user.click(update);
    await user.click(await screen.findByRole("button", { name: "Overwrite" }));
    expect(await row.findByText("Updated instructions.")).toBeVisible();
    expect(update).not.toBeInTheDocument();
    expect(await filesIn(sandbox.skillFolderIn("cursor", "pdf-tools"))).toEqual(
      revised
    );
  });
});
