import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { fireEvent, screen, waitFor, within } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  disconnectGitHub,
  installTwoBranches,
  publishChangedFolder,
  useCoreSandbox,
} from "../../../core/testing/core-sandbox";
import { withAllowance } from "../../../core/testing/fake-github-account";
import { filesIn } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  pdfToolsFiles,
  revisedPdfToolsFiles as revised,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import {
  expectToast,
  findDismissNotification,
  findSideItem,
  findSkillRow,
  findSkills,
  openTool,
  showUpdates,
  tab,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";
import {
  updateCheckSteps,
  repository,
  allClear,
  checkButton,
  check,
  button,
  returnAfter,
} from "../testing/update-checks";

const sandbox = useCoreSandbox();
const { installPair, interruptMixedCheck } = updateCheckSteps(sandbox);

afterEach(() => {
  vi.useRealTimers();
});

describe("a check GitHub or the network interrupts", () => {
  it.each(["offline", "rate limit"])(
    "explains being %s, for checks and for adding Skills",
    async (problem) => {
      await sandbox.installSkill(repository, pdfToolsFiles, []);

      if (problem === "offline") {
        await sandbox.github.close();
      } else {
        sandbox.github.simulateRateLimit();
      }

      const user = userEvent.setup();
      renderLoadout(sandbox.launchEngine());
      await check(user);
      const [checkReason, addReason] =
        problem === "offline"
          ? [/internet connection/i, /internet connection/i]
          : [
              /GitHub limits.*try again at/i,
              /rate limit.*connect GitHub CLI in Settings for a higher limit/i,
            ];
      expect(await screen.findByRole("alert")).toHaveTextContent(checkReason!);
      await openTool(user, "All Skills");
      await findSkills(user, repository);
      expect(
        await within(screen.getByRole("main")).findByRole("alert")
      ).toHaveTextContent(addReason!);
    }
  );

  it("offers Try again once after each interruption, then the usual wait", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    let attempts = 0;
    const { request } = sandbox.account;
    sandbox.account.request = (url, init) => {
      if (url.includes("/branches/") && ++attempts <= 2) {
        return Promise.reject(new Error("Offline"));
      }

      return request(url, init);
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 0, 1, 11, 29, 50));
    renderLoadout(sandbox.launchEngine());
    await check();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      /internet connection.*Checked 0 of 1 Skill.*try again at 11:30/i
    );
    const retry = await screen.findByRole("button", { name: "Try again" });
    const messages = observeAnnouncements();
    await returnAfter(9999);
    expect(retry).toHaveAttribute("aria-disabled", "true");
    await returnAfter(1);
    await waitFor(() =>
      expect(retry).not.toHaveAttribute("aria-disabled", "true")
    );
    expect(alert).not.toHaveTextContent(/try again at/i);
    expect(messages).toEqual([]);
    expect(attempts).toBe(1);
    retry.focus();
    await userEvent.setup().keyboard("{Enter}");
    await waitFor(() => expect(alert).toHaveTextContent(/try again at 11:31/i));
    expect(retry).toHaveFocus();
    expect(retry).toHaveAttribute("aria-disabled", "true");
    await returnAfter(10_000);
    expect(attempts).toBe(2);
    await Promise.all([fireEvent.click(retry), fireEvent.click(retry)]);
    await expectToast(allClear);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(attempts).toBe(3);
    expect(await findDismissNotification()).toHaveFocus();
  });

  it("keeps partial results, Try again and what it couldn't check across a restart", async () => {
    const { reconnect } = await interruptMixedCheck();
    const first = renderLoadout(sandbox.launchEngine());
    await check();
    const message =
      /Checked 1 of 3 Skills.*1 update available.*Couldn't check 1 Skill.*try again at/i;
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    first.unmount();
    reconnect();
    renderLoadout(sandbox.launchEngine());
    await findSkillRow("slides");
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    await fireEvent.click(button("Open Updates"));
    const unavailable = within(
      await screen.findByRole("region", { name: "Couldn’t check" })
    );
    expect(unavailable.getAllByRole("listitem")).toHaveLength(1);
    expect(unavailable.getByRole("listitem", { name: "slides" })).toBeVisible();
    await returnAfter(10_000);
    await fireEvent.click(button("Try again"));
    await expectToast("1 update available. Couldn't check 1 Skill.");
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
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(retry).toHaveAttribute("aria-disabled", "true");
    await returnAfter(5000);
    await waitFor(() =>
      expect(retry).not.toHaveAttribute("aria-disabled", "true")
    );
    await fireEvent.click(await findDismissNotification());
    await returnAfter(15 * 60_000);
    expect(await reopened.checkForUpdatesIfDue()).toMatchObject({
      kind: "skipped",
      reason: "not-due",
    });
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
      if (offline && url.includes("/slides/branches/")) {
        throw new Error("Offline");
      }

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
    await expectToast("All Skills are up to date.");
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
      /GitHub limits.*Checked 0 of 1 Skill.*try again at/i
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
      /GitHub limits.*Checked 1 of 2 Skills.*try again at/i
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

      if (Date.now() < reset * 1000) {
        return withAllowance(response, 6, reset);
      }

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
      /GitHub limits.*Checked 0 of 3 Skills.*try again at 11:31/i
    );
    expect(
      within(screen.getByRole("main")).getByText(/^GitHub limits/)
    ).toBeVisible();
    expect(button("Set up in Settings")).toBeEnabled();
    await vi.advanceTimersByTimeAsync(60_000);
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(sandbox.github.branchRequests).toHaveLength(before);
    // Relearn exactly enough for the two branches before the user retries.
    await engine.previewSource(repository);
    retrying = true;
    await fireEvent.click(retry);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Checked 2 of 3 Skills.*try again at 12:31/i
      )
    );
    expect(sandbox.github.branchRequests.slice(before + 1)).toMatchObject([
      { status: 304 },
    ]);
    expect(screen.queryByText(allClear)).toBeNull();
  });

  it("leads to Settings during a long wait, then offers an explicit Try again", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    const { request } = sandbox.account;
    let attempts = 0;
    sandbox.account.request = async (url, init) => {
      if (url.includes("/branches/") && ++attempts === 1) {
        return new Response(null, {
          status: 429,
          headers: { "Retry-After": "3600" },
        });
      }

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
      /GitHub limits.*Checked 0 of 1 Skill.*try again at 12:30/i
    );
    expect(
      screen.getByText("GitHub limits how often Loadout can check.")
    ).toBeVisible();
    await fireEvent.click(button("Set up in Settings"));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "GitHub" })).toHaveFocus()
    );
    await fireEvent.click(button("Connect GitHub CLI"));
    const retry = await screen.findByRole("button", { name: "Try again" });
    await fireEvent.click(tab("Library"));
    expect(await findSideItem("Updates")).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(retry).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("alert")).not.toHaveTextContent(/12:30/);
    expect(attempts).toBe(1);
    await fireEvent.click(retry);
    await expectToast(allClear);
    expect(attempts).toBe(2);
  });
});
