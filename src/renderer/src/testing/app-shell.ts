import { setImmediate } from "node:timers/promises";
import userEvent from "@testing-library/user-event";
import { screen } from "@testing-library/vue";
import { vi } from "vitest";
import type { CoreSandbox } from "../../../core/testing/core-sandbox";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
  revisedPdfToolsFiles,
} from "../../../core/testing/skill-fixtures";
import { showUpdates, tab } from "./loadout-queries";
import { renderLoadout } from "./render-loadout";

export function controlFrames() {
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
  });

  return async () => {
    vi.advanceTimersToNextFrame();
    await setImmediate();
  };
}

export function appShellSteps(sandbox: CoreSandbox) {
  function publishPdfToolsUpdate() {
    sandbox.github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
  }

  async function installWithModifiedCursorCopy() {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, ["cursor"]);
    await sandbox.seedTargetFolder("cursor", "pdf-tools", pdfToolsLocalChange);
  }

  function openLoadout(engine = sandbox.launchEngine()) {
    const user = userEvent.setup();
    renderLoadout(engine);

    return {
      user,
      show: (name: "Library" | "Updates" | "Settings") =>
        name === "Updates" ? showUpdates(user) : user.click(tab(name)),
      click: async (name: string) =>
        user.click(await screen.findByRole("button", { name })),
    };
  }

  return { publishPdfToolsUpdate, installWithModifiedCursorCopy, openLoadout };
}
