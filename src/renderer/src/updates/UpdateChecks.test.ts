import { join } from "node:path";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { fireEvent, screen, waitFor, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import type { CoreEngine } from "../../../core/api";
import {
  delayBranchResponse,
  disconnectGitHub,
  installTwoBranches,
  publishChangedFolder,
  useCoreSandbox,
} from "../../../core/testing/core-sandbox";
import { withAllowance } from "../../../core/testing/fake-github-account";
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
  findDismissNotification,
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

const sandbox = useCoreSandbox();
const repository = "acme/tools";
const allClear = "All Skills are up to date.";
const available = "You can check for updates again.";

afterEach(() => {
  vi.useRealTimers();
});

function checkButton() {
  return screen.getByRole("button", { name: /^(Check now|Checking…)$/ });
}

// Not the announcement, which says the same.
function findWait() {
  return screen.findByText(/^Check again at /, { selector: "p" });
}

async function check(user: UserEvent = userEvent.setup()) {
  if (!screen.queryByRole("heading", { level: 1, name: "Updates" }))
    await showUpdates(user);
  await user.click(await screen.findByRole("button", { name: "Check now" }));
}

function button(name: string | RegExp) {
  return screen.getByRole("button", { name });
}

async function returnAfter(ms: number) {
  vi.setSystemTime(Date.now() + ms);
  await fireEvent(window, new Event("focus"));
}

function makePrivate(name: string, files: Record<string, string>) {
  sandbox.github.publish(name, { files, private: true });
}

async function installPair() {
  await sandbox.installSkill(repository, pdfToolsFiles, []);
  await sandbox.installSkill("acme/slides", slidesFiles, []);
}

async function scheduledResult(engine: CoreEngine) {
  const result = await engine.checkForUpdatesIfDue();
  if (result.kind === "skipped") throw new Error("Expected a scheduled check.");
  return result;
}

// Retry becomes possible in time, and stays dismissed once dismissed.
async function expectOneRetry() {
  const requests = sandbox.github.branchRequests.length;
  await returnAfter(10_000);
  expect(
    await screen.findByRole("button", { name: "Retry" })
  ).not.toHaveAttribute("aria-disabled", "true");
  await fireEvent.click(await findDismissNotification());
  await fireEvent.focus(window);
  await userEvent.setup().tab();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(sandbox.github.branchRequests).toHaveLength(requests);
}

// Opens the question about removing a Skill, over whatever a check is doing.
async function askToRemove(user: UserEvent, name = "pdf-tools") {
  await openTool(user, "All Skills");
  const page =
    screen.queryByRole("article", { name }) ?? (await openSkill(user, name));
  const trigger = within(page).getByRole("button", {
    name: /^Remove from Library/,
  });
  await user.click(trigger);
  const dialog = await screen.findByRole("alertdialog");
  return {
    dialog,
    trigger,
    cancel: () =>
      user.click(within(dialog).getByRole("button", { name: "Cancel" })),
    confirm: () =>
      user.click(
        within(dialog).getByRole("button", { name: "Remove from Library" })
      ),
  };
}

function withDelayedResult(engine: CoreEngine) {
  const pending = gate();
  const finished = gate();
  return {
    pending,
    finished: finished.waiting,
    engine: {
      ...engine,
      async checkForUpdates() {
        const result = await engine.checkForUpdates();
        finished.release();
        await pending.waiting;
        return result;
      },
    } satisfies CoreEngine,
  };
}

// The user asks while a scheduled check is already running, then opens a
// question before it answers.
async function joinCheckBehindQuestion(now?: () => number) {
  const branch = delayBranchResponse(sandbox);
  const engine = sandbox.launchEngine(undefined, now);
  const user = userEvent.setup();
  const { finishScheduledCheck } = renderLoadout(engine);
  await findSkillRow("pdf-tools");
  const scheduled = engine.checkForUpdatesIfDue();
  await branch.started;
  await check(user);
  const question = await askToRemove(user);
  branch.release();
  return { user, engine, scheduled, finishScheduledCheck, ...question };
}

async function interruptMixedCheck() {
  await installPair();
  await sandbox.installSkill("acme/zed", namedSkillFiles("zed"), []);
  const { commitSha } = sandbox.github.publish(repository, { files: revised });
  makePrivate("acme/slides", slidesFiles);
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

describe("a check GitHub or the network interrupts", () => {
  it.each(["offline", "rate limit"])(
    "explains being %s, for checks and for adding Skills",
    async (problem) => {
      await sandbox.installSkill(repository, pdfToolsFiles, []);
      if (problem === "offline") await sandbox.github.close();
      else sandbox.github.simulateRateLimit();
      const user = userEvent.setup();
      renderLoadout(sandbox.launchEngine());
      await check(user);
      const [checkReason, addReason] =
        problem === "offline"
          ? [/internet connection/i, /internet connection/i]
          : [
              /rate limit.*retry at/i,
              /rate limit.*sign in with GitHub in Settings for higher rate limits/i,
            ];
      expect(await screen.findByRole("alert")).toHaveTextContent(checkReason!);
      await openTool(user, "All Skills");
      await findSkills(user, repository);
      expect(
        await within(screen.getByRole("main")).findByRole("alert")
      ).toHaveTextContent(addReason!);
    }
  );

  it("offers one Retry after each interruption, then the usual wait", async () => {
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
    renderLoadout(sandbox.launchEngine());
    await check();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      /internet connection.*Checked 0 of 1 Skill.*retry at 11:30:00/i
    );
    const retry = await screen.findByRole("button", { name: "Retry" });
    const messages = observeAnnouncements();
    await returnAfter(9999);
    expect(retry).toHaveAttribute("aria-disabled", "true");
    await returnAfter(1);
    await waitFor(() =>
      expect(retry).not.toHaveAttribute("aria-disabled", "true")
    );
    expect(alert).toHaveTextContent(/you can retry now/i);
    expect(messages).toEqual([]);
    expect(attempts).toBe(1);
    retry.focus();
    await userEvent.setup().keyboard("{Enter}");
    await waitFor(() => expect(alert).toHaveTextContent(/retry at 11:30:10/i));
    expect(retry).toHaveFocus();
    expect(retry).toHaveAttribute("aria-disabled", "true");
    await returnAfter(10_000);
    expect(attempts).toBe(2);
    await Promise.all([fireEvent.click(retry), fireEvent.click(retry)]);
    await expectToast(allClear);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(attempts).toBe(3);
    expect(await findDismissNotification()).toHaveFocus();
  });

  it("keeps partial results, Retry and what it couldn't check across a restart", async () => {
    const { reconnect } = await interruptMixedCheck();
    const first = renderLoadout(sandbox.launchEngine());
    await check();
    const message =
      /Checked 1 of 3 Skills.*1 update available.*1 Source unavailable.*retry at/i;
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    first.unmount();
    reconnect();
    renderLoadout(sandbox.launchEngine());
    await findSkillRow("slides");
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    await fireEvent.click(button("View affected Skills"));
    const unavailable = within(
      await screen.findByRole("region", { name: "Couldn’t check" })
    );
    expect(unavailable.getAllByRole("listitem")).toHaveLength(1);
    expect(unavailable.getByRole("listitem", { name: "slides" })).toBeVisible();
    await returnAfter(10_000);
    await fireEvent.click(button("Retry"));
    await expectToast(
      "Checked 2 of 3 Skills. 1 update available. 1 Source unavailable."
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("never retries by itself after a restart", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish(repository, { files: revised });
    vi.useFakeTimers({ toFake: ["Date"] });
    const reconnect = disconnectGitHub(sandbox);
    const engine = sandbox.launchEngine();
    await engine.setUpdateSettings({ frequency: "6h", autoApplyUpdates: true });
    const first = renderLoadout(engine);
    await check();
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
    await findSkillRow("pdf-tools");
    await fireEvent.focus(window);
    held.release();
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(retry).toHaveAttribute("aria-disabled", "true");
    await returnAfter(5000);
    await waitFor(() =>
      expect(retry).not.toHaveAttribute("aria-disabled", "true")
    );
    await fireEvent.click(await findDismissNotification());
    await returnAfter(15 * 60_000);
    expect(await reopened.checkForUpdatesIfDue()).toEqual({ kind: "skipped" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sandbox.github.branchRequests).toHaveLength(requests);
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
  });

  it("finishes a week-old check from where it stopped", async () => {
    await installPair();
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
    await check();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Checked 1 of 2"
    );
    const before = sandbox.github.branchRequests.length;
    offline = false;
    await returnAfter(7 * 86_400_000);
    await waitFor(() =>
      expect(checkButton()).not.toHaveAttribute("aria-disabled")
    );
    await check();
    await expectToast("No updates found across all batches.");
    expect(sandbox.github.branchRequests).toHaveLength(before + 1);
  });

  it("reports a check cut short by a folder that needs another request", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const reset = Math.floor(Date.now() / 1000) + 900;
    const paths = await publishChangedFolder(
      sandbox,
      repository,
      (response, requestNumber) =>
        withAllowance(response, 7 - requestNumber, reset)
    );
    renderLoadout(sandbox.launchEngine());
    await check();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /reserve five GitHub requests.*Checked 0 of 1 Skill.*retry at/i
    );
    expect(paths).toEqual([
      "/repos/acme/tools/branches/main",
      expect.stringContaining("/git/trees/"),
    ]);
  });

  it("explains a Library too large for one GitHub window", async () => {
    await installPair();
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
    await check();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /more than one GitHub allowance window.*Checked 1 of 2 Skills.*retry at/i
    );
    expect(sandbox.github.branchRequests).toHaveLength(before + 1);
  });

  it("explains the requests it keeps back, on the page and in the notification", async () => {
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
    await showUpdates();
    await fireEvent.click(
      await screen.findByRole("button", { name: "Check now" })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /reserve five GitHub requests.*Checked 0 of 3 Skills.*retry at 11:31:00/i
    );
    expect(
      within(screen.getByRole("main")).getByText(/reserve five GitHub requests/)
    ).toBeVisible();
    expect(button("Sign in with GitHub")).toBeEnabled();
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
    expect(screen.queryByText(allClear)).toBeNull();
  });

  it("offers sign-in for a long wait, then an explicit Retry", async () => {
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
    renderLoadout(sandbox.launchEngine());
    await showUpdates();
    await fireEvent.click(
      await screen.findByRole("button", { name: "Check now" })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /rate limit.*Checked 0 of 1 Skill.*retry at 12:30:00/i
    );
    expect(
      screen.getByText("GitHub's rate limit is preventing more checks.")
    ).toBeVisible();
    await fireEvent.click(button("Sign in with GitHub"));
    expect(
      await screen.findByRole("dialog", { name: "Sign in to GitHub" })
    ).toBeVisible();
    await screen.findByText("WDJB-MJHT");
    await vi.advanceTimersByTimeAsync(5000);
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await findPlace("Updates")).toHaveAttribute("aria-current", "page");
    expect(retry).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("alert")).not.toHaveTextContent(/12:30:00/);
    expect(attempts).toBe(1);
    await fireEvent.click(retry);
    await expectToast(allClear);
    expect(attempts).toBe(2);
  });

  it("says when checking is possible again if the notification was dismissed", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    disconnectGitHub(sandbox);
    vi.useFakeTimers({
      toFake: ["Date", "requestAnimationFrame", "cancelAnimationFrame"],
    });
    renderLoadout(sandbox.launchEngine());
    await check();
    await screen.findByRole("alert");
    await fireEvent.click(await findDismissNotification());
    await vi.advanceTimersByTimeAsync(40);
    const messages = observeAnnouncements();
    await returnAfter(10_000);
    await waitFor(() => expect(messages).toEqual([available]));
  });

  it("doesn't say so once there is nothing left to check", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    renderLoadout(sandbox.launchEngine());
    const user = userEvent.setup();
    await check(user);
    await screen.findByRole("status");
    const { confirm } = await askToRemove(user);
    await confirm();
    await screen.findByRole("heading", { name: "Your Library is empty" });
    const messages = observeAnnouncements();
    await returnAfter(60_000);
    expect(messages).toEqual([]);
  });

  it("shows a limit found while adding Skills on Updates too", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const user = userEvent.setup();
    renderLoadout(sandbox.launchEngine());
    await findSkillRow("pdf-tools");
    sandbox.github.simulateRateLimit(3600);
    await findSkills(user, repository);
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "All Skills" }));
    await showUpdates(user);
    expect(
      await screen.findByText("GitHub's rate limit is preventing more checks.")
    ).toBeVisible();
    expect(checkButton()).toHaveAttribute("aria-disabled", "true");
  });

  it.each([true, false])(
    "recovers Retry after reads out of order only for a failure still shown (dismissed: %s)",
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
    await findSkillRow("pdf-tools");
    await expectOneRetry();
  });

  it("recovers Retry on focus after the Library couldn't be read, without replaying a dismissal", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const reconnect = disconnectGitHub(sandbox);
    const engine = sandbox.launchEngine();
    let failing = false;
    renderLoadout({
      ...engine,
      async getLibraryOverview() {
        if (failing) throw new Error("Overview unavailable");
        return engine.getLibraryOverview();
      },
    });
    await findSkillRow("pdf-tools");
    failing = true;
    await check();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Overview unavailable"
    );
    failing = false;
    reconnect();
    await expectOneRetry();
  });

  it("doesn't replay a dismissed problem when the first read arrives late", async () => {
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
    await findSkillRow("pdf-tools");
    await fireEvent.focus(window);
    const user = userEvent.setup();
    await check(user);
    await user.click(await findDismissNotification());
    held.release();
    await user.tab();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps an interruption's counts true as Skills are updated and removed", async () => {
    const { commitSha } = await interruptMixedCheck();
    const engine = sandbox.launchEngine();
    renderLoadout(engine);
    const user = userEvent.setup();
    await check(user);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/1 update available.*1 Source unavailable/);
    await engine.updateSkills([{ skillName: "pdf-tools", commitSha }]);
    await fireEvent.focus(window);
    await waitFor(() =>
      expect(alert).not.toHaveTextContent(/update available/)
    );
    const { confirm } = await askToRemove(user, "slides");
    await confirm();
    await waitFor(() =>
      expect(alert).toHaveTextContent("Checked 1 of 2 Skills")
    );
    expect(alert).not.toHaveTextContent(/Source unavailable/);
    expect(
      screen.queryByRole("button", { name: "View affected Skills" })
    ).toBeNull();
    expect(button("Retry")).toHaveAttribute("aria-disabled", "true");
  });
});

describe("results that arrive behind a question", () => {
  it("wait for the answer, dropping progress and deadlines that no longer matter", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const { pending, engine } = withDelayedResult(sandbox.launchEngine());
    const user = userEvent.setup();
    renderLoadout(engine);
    await findSkillRow("pdf-tools");
    const messages = observeAnnouncements();
    vi.useFakeTimers({ toFake: ["Date"] });
    await check(user);
    const { trigger, cancel } = await askToRemove(user);
    pending.release();
    await new Promise((resolve) => setTimeout(resolve, 250));
    await returnAfter(60_000);
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    expect(messages).toEqual([]);
    await cancel();
    await expectToast(allClear);
    expect(trigger).toHaveFocus();
    vi.useRealTimers();
    await waitForAnnouncer();
    expect(messages).toEqual([available]);
  });

  it("show the shared result once when a scheduled check was already running", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const initial = sandbox.github.branchRequests.length;
    const { scheduled, dialog, trigger, cancel } =
      await joinCheckBehindQuestion();
    await scheduled;
    expect(dialog).toBeVisible();
    expect(screen.queryByText(allClear)).toBeNull();
    await cancel();
    await expectToast(allClear);
    expect(trigger).toHaveFocus();
    expect(sandbox.github.branchRequests).toHaveLength(initial + 1);
  });

  it("don't advertise an update whose Skill the user just removed", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    sandbox.github.publish(repository, { files: revised });
    const { scheduled, confirm } = await joinCheckBehindQuestion();
    await scheduled;
    await confirm();
    await expectToast("Update check finished.");
    expect(screen.queryByText("1 update available.")).toBeNull();
  });

  it.each(["completed", "limited"])(
    "keep automatic changes through a %s scheduled check",
    async (outcome) => {
      await sandbox.installSkill(repository, pdfToolsFiles, []);
      sandbox.github.publish(repository, { files: revised });
      await sandbox
        .launchEngine()
        .setUpdateSettings({ frequency: "daily", autoApplyUpdates: true });
      vi.useFakeTimers({ toFake: ["Date"] });
      const { engine, scheduled, finishScheduledCheck, trigger, cancel } =
        await joinCheckBehindQuestion();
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
      await cancel();
      expect(
        await screen.findByRole(outcome === "limited" ? "alert" : "status")
      ).toHaveTextContent("1 Skill updated automatically.");
      expect(trigger).toHaveFocus();
    }
  );

  it.each(["background", "skipped"] as const)(
    "keep an automatic result after a %s result from the tray",
    async (source) => {
      await sandbox.installSkill(repository, pdfToolsFiles, []);
      sandbox.github.publish(repository, { files: revised });
      await sandbox
        .launchEngine()
        .setUpdateSettings({ frequency: "daily", autoApplyUpdates: true });
      const { scheduled, finishScheduledCheck, cancel } =
        await joinCheckBehindQuestion();
      await scheduled;
      await findWait();
      finishScheduledCheck(
        source === "background"
          ? { kind: "background" }
          : { kind: "manual", result: { kind: "skipped" } }
      );
      await cancel();
      await expectToast("1 Skill updated automatically.");
      expect(screen.queryByText(/No check ran/)).toBeNull();
    }
  );

  it("replace a waiting all-clear when the next scheduled check fails", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const { engine, scheduled, finishScheduledCheck, trigger, cancel } =
      await joinCheckBehindQuestion();
    await scheduled;
    vi.setSystemTime(Date.now() + 24 * 3_600_000);
    sandbox.github.simulateRateLimit();
    await expect(engine.checkForUpdatesIfDue()).rejects.toThrow(/rate limit/);
    finishScheduledCheck({
      kind: "error",
      message: "GitHub's rate limit has been reached.",
    });
    await nextTick();
    expect(screen.queryByRole("alert")).toBeNull();
    await cancel();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /rate limit.*Checked 0 of 1 Skill.*retry at/i
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it.each([
    { changed: false, expected: allClear },
    { changed: true, expected: "1 update available." },
  ])(
    "show only '$expected' after scheduled retries",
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
      const { engine, scheduled, finishScheduledCheck, trigger, cancel } =
        await joinCheckBehindQuestion(() => now);
      await expect(scheduled).rejects.toThrow(/503/);
      now += retry;
      await expect(engine.checkForUpdatesIfDue()).rejects.toThrow(/503/);
      finishScheduledCheck({ kind: "error", message: "HTTP 503" });
      await nextTick();
      expect(screen.queryByRole("alert")).toBeNull();
      if (changed) sandbox.github.publish(repository, { files: revised });
      now += retry;
      finishScheduledCheck(await scheduledResult(engine));
      await cancel();
      await expectToast(expected);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(trigger).toHaveFocus();
      expect(branches).toBe(3);
    }
  );

  it("retire a warning that a scheduled check resolves in the meantime", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill(repository, pdfToolsFiles, ["cursor"]);
    makePrivate(repository, pdfToolsFiles);
    let now = 0;
    const { pending, finished, engine } = withDelayedResult(
      sandbox.launchEngine(undefined, () => now)
    );
    const { finishScheduledCheck } = renderLoadout(engine);
    const user = userEvent.setup();
    await check(user);
    const { cancel } = await askToRemove(user);
    const messages = observeAnnouncements();
    // A scheduled check joins one that is still running.
    await finished;
    pending.release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    sandbox.github.publish(repository, { files: pdfToolsFiles });
    now += 24 * 3_600_000;
    finishScheduledCheck(await scheduledResult(engine));
    await cancel();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText(/Source unavailable/)).toBeNull();
    expect(messages).toEqual([]);
  });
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
    finishScheduledCheck({ kind: "manual", result: { kind: "skipped" } });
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
        if (offline) throw new Error("Offline.");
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
        if (fail) throw new Error("Read failed.");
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
    makePrivate("acme/slides", slidesFiles);
    vi.setSystemTime(Date.now() + 15 * 60_000);
    finishScheduledCheck(await scheduledResult(engine));
    await screen.findByRole("heading", { name: "Couldn’t check" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("update a warning in place as Sources come back", async () => {
    await installPair();
    makePrivate(repository, pdfToolsFiles);
    makePrivate("acme/slides", slidesFiles);
    let now = 0;
    const engine = sandbox.launchEngine(undefined, () => now);
    const { finishScheduledCheck } = renderLoadout(engine);
    await check();
    await expectToast("Checked 0 of 2 Skills. 2 Sources unavailable.");
    sandbox.github.publish("acme/slides", { files: slidesFiles });
    now += 24 * 3_600_000;
    finishScheduledCheck(await scheduledResult(engine));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Checked 1 of 2 Skills. 1 Source unavailable."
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
