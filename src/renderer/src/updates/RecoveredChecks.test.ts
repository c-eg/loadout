import userEvent from "@testing-library/user-event";
import { fireEvent, screen, waitFor } from "@testing-library/vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreEngine } from "../../../core/api";
import {
  disconnectGitHub,
  useCoreSandbox,
} from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import { pdfToolsFiles } from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import {
  findDismissNotification,
  findSkillRow,
  findSkills,
  showUpdates,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";
import {
  updateCheckSteps,
  repository,
  available,
  checkButton,
  check,
  button,
  returnAfter,
  askToRemove,
} from "../testing/update-checks";

const sandbox = useCoreSandbox();
const { interruptMixedCheck } = updateCheckSteps(sandbox);

afterEach(() => {
  vi.useRealTimers();
});

// Nobody can tell how far a failed check got until a later read.
function withoutState(engine: CoreEngine): CoreEngine {
  return {
    ...engine,
    checkForUpdates: () =>
      engine.checkForUpdates().catch((error: Error) => {
        throw new Error(error.message);
      }),
  };
}

// Try again becomes possible in time, and stays dismissed once dismissed.
async function expectOneRetry() {
  const requests = sandbox.github.branchRequests.length;
  await returnAfter(10_000);
  expect(
    await screen.findByRole("button", { name: "Try again" })
  ).not.toHaveAttribute("aria-disabled", "true");
  await fireEvent.click(await findDismissNotification());
  await fireEvent.focus(window);
  await userEvent.setup().tab();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(sandbox.github.branchRequests).toHaveLength(requests);
}

describe("a check GitHub or the network interrupts", () => {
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
      await screen.findByText("GitHub limits how often Loadout can check.")
    ).toBeVisible();
    expect(checkButton()).toHaveAttribute("aria-disabled", "true");
  });

  it.each([true, false])(
    "recovers Try again after reads out of order only for a failure still shown (dismissed: %s)",
    async (dismissed) => {
      await sandbox.installSkill(repository, pdfToolsFiles, []);
      vi.useFakeTimers({ toFake: ["Date"] });
      const reconnect = disconnectGitHub(sandbox);
      const engine = sandbox.launchEngine();
      const captured = gate();
      const held = gate();
      const expired = gate();
      const checkForUpdates = vi.fn<typeof engine.checkForUpdates>(
        withoutState(engine).checkForUpdates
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
          } else if (state.interruption) {
            expired.release();
          }

          return state;
        },
      });
      const user = userEvent.setup();
      await check(user);
      await screen.findByRole("alert");
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
      reconnect();
      await fireEvent.focus(window);
      await captured.waiting;

      if (dismissed) {
        await user.click(await findDismissNotification());
      }

      await returnAfter(10_000);
      await expired.waiting;
      held.release();
      await user.tab();
      expect(screen.queryAllByRole("alert")).toHaveLength(dismissed ? 0 : 1);
      const retries = screen.queryAllByRole("button", { name: "Try again" });
      expect(retries).toHaveLength(dismissed ? 0 : 1);
      expect(retries[0]?.getAttribute("aria-disabled")).not.toBe("true");
      expect(checkForUpdates).toHaveBeenCalledTimes(1);
    }
  );

  it("offers Try again even if only the read after it says how far it got", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    disconnectGitHub(sandbox);
    renderLoadout(withoutState(sandbox.launchEngine()));
    await check();
    expect(await screen.findByRole("alert")).toHaveTextContent(/try again at/i);
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("recovers Try again on focus after a failed startup read without replaying a dismissal", async () => {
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

  it("recovers Try again on focus after the Library couldn't be read, without replaying a dismissal", async () => {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    vi.useFakeTimers({ toFake: ["Date"] });
    const reconnect = disconnectGitHub(sandbox);
    const engine = sandbox.launchEngine();
    let failing = false;
    renderLoadout({
      ...engine,
      async getLibraryOverview() {
        if (failing) {
          throw new Error("Overview unavailable");
        }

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

        if (delay) {
          await held.waiting;
        }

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
    expect(alert).toHaveTextContent(
      /1 update available.*Couldn't check 1 Skill/
    );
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
    expect(alert).not.toHaveTextContent(/Couldn't check/);
    expect(screen.queryByRole("button", { name: "Open Updates" })).toBeNull();
    expect(button("Try again")).toHaveAttribute("aria-disabled", "true");
  });
});
