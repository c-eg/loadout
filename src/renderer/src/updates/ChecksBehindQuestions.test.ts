import userEvent from "@testing-library/user-event";
import { screen } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import {
  delayBranchResponse,
  useCoreSandbox,
} from "../../../core/testing/core-sandbox";
import {
  pdfToolsFiles,
  revisedPdfToolsFiles as revised,
} from "../../../core/testing/skill-fixtures";
import {
  observeAnnouncements,
  waitForAnnouncer,
} from "../testing/announcements";
import { expectToast, findSkillRow } from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";
import {
  updateCheckSteps,
  repository,
  allClear,
  available,
  findWait,
  check,
  returnAfter,
  scheduledResult,
  askToRemove,
  withDelayedResult,
} from "../testing/update-checks";

const sandbox = useCoreSandbox();
const { makePrivate } = updateCheckSteps(sandbox);

afterEach(() => {
  vi.useRealTimers();
});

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
