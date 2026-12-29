import userEvent, { type UserEvent } from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { vi } from "vitest";
import type { CoreEngine } from "../../../core/api";
import type { CoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles as revised,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { outcomeOf } from "../../../shared/loadout-bridge";
import { openSkill, openTool, showUpdates } from "./loadout-queries";

export const repository = "acme/tools";
export const allClear = "All Skills are up to date.";
export const available = "You can check for updates again.";

export function checkButton() {
  return screen.getByRole("button", { name: /^(Check now|Checking…)$/ });
}

// Not the announcement, which says the same.
export function findWait() {
  return screen.findByText(/^Check again at /, { selector: "p" });
}

export async function check(user: UserEvent = userEvent.setup()) {
  if (!screen.queryByRole("heading", { level: 1, name: "Updates" })) {
    await showUpdates(user);
  }

  await user.click(await screen.findByRole("button", { name: "Check now" }));
}

export function button(name: string | RegExp) {
  return screen.getByRole("button", { name });
}

export async function returnAfter(ms: number) {
  vi.setSystemTime(Date.now() + ms);
  await fireEvent(window, new Event("focus"));
}

// How a scheduled check went, as the main process would tell the window.
export async function scheduledResult(engine: CoreEngine) {
  const result = await outcomeOf(engine.checkForUpdatesIfDue());

  if (result.kind === "skipped") {
    throw new Error("Expected a scheduled check.");
  }

  return result;
}

// Opens the question about removing a Skill, over whatever a check is doing.
export async function askToRemove(user: UserEvent, name = "pdf-tools") {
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

export function withDelayedResult(engine: CoreEngine) {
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

export function updateCheckSteps(sandbox: CoreSandbox) {
  function makePrivate(name: string, files: Record<string, string>) {
    sandbox.github.publish(name, { files, private: true });
  }

  async function installPair() {
    await sandbox.installSkill(repository, pdfToolsFiles, []);
    await sandbox.installSkill("acme/slides", slidesFiles, []);
  }

  async function interruptMixedCheck() {
    await installPair();
    await sandbox.installSkill("acme/zed", namedSkillFiles("zed"), []);
    const { commitSha } = sandbox.github.publish(repository, {
      files: revised,
    });
    makePrivate("acme/slides", slidesFiles);
    const { request } = sandbox.account;
    sandbox.account.request = async (url, init) => {
      if (url.includes("/zed/branches/")) {
        throw new Error("Offline");
      }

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

  return { makePrivate, installPair, interruptMixedCheck };
}
