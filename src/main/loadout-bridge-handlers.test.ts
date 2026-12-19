import { nativeTheme, type WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import {
  delayBranchResponse,
  previewOnlySkill,
  useCoreSandbox,
} from "../core/testing/core-sandbox";
import { pdfToolsFiles } from "../core/testing/skill-fixtures";
import {
  loadoutBridgeChannels,
  scheduledCheckFinished,
  type LoadoutBridge,
  type LoadoutOperations,
  type ScheduledCheckResult,
} from "../shared/loadout-bridge";
import { registerLoadoutBridgeHandlers } from "./loadout-bridge-handlers";
import { withWindowAppearance } from "./window-appearance";

type Listener = (
  event: { senderFrame: unknown },
  ...args: unknown[]
) => Promise<unknown>;

type CheckListener = (event: unknown, result: ScheduledCheckResult) => void;
const preload = vi.hoisted(() => ({
  bridge: undefined as LoadoutBridge | undefined,
  events: new Map<string, CheckListener>(),
  invoke: undefined as
    ((channel: string, ...args: unknown[]) => Promise<unknown>) | undefined,
}));

vi.mock("electron", () => ({
  nativeTheme: { themeSource: "system" },
  contextBridge: {
    exposeInMainWorld(_key: string, api: LoadoutBridge) {
      preload.bridge = api;
    },
  },
  ipcRenderer: {
    on(channel: string, listener: CheckListener) {
      preload.events.set(channel, listener);
    },
    off(channel: string, listener: CheckListener) {
      if (preload.events.get(channel) === listener)
        preload.events.delete(channel);
    },
    invoke(channel: string, ...args: unknown[]) {
      if (!preload.invoke) throw new Error("No window is open.");
      return preload.invoke(channel, ...args);
    },
  },
}));

await import("../preload/index");

const rendererUrl = "file:///loadout/out/renderer/index.html";
const bridgeMethods = Object.keys(loadoutBridgeChannels) as Array<
  keyof LoadoutOperations
>;

// Mirrors the main process, which spreads the whole Core Engine into the bridge.
function echoingEngine() {
  return {
    ...Object.fromEntries(
      bridgeMethods.map((method) => [
        method,
        vi.fn<(...args: unknown[]) => Promise<unknown>>(async (...args) => ({
          method,
          args,
        })),
      ])
    ),
    checkSkillForUpdate: vi.fn<() => Promise<boolean>>(async () => true),
  } as unknown as LoadoutOperations & {
    checkSkillForUpdate(): Promise<boolean>;
  };
}

function openWindow(bridge: LoadoutOperations) {
  const mainFrame = { url: rendererUrl };
  const listeners = new Map<string, Listener>();
  const contents = {
    mainFrame,
    ipc: {
      handle(channel: string, listener: Listener) {
        listeners.set(channel, listener);
      },
    },
  };
  registerLoadoutBridgeHandlers(
    contents as unknown as WebContents,
    rendererUrl,
    bridge
  );
  function send(channel: string, senderFrame: unknown, ...args: unknown[]) {
    const listener = listeners.get(channel);
    if (!listener) throw new Error(`Nothing handles ${channel}.`);
    return listener({ senderFrame }, ...args);
  }
  preload.invoke = (channel, ...args) => send(channel, mainFrame, ...args);
  return { mainFrame, channels: [...listeners.keys()], send };
}

function rendererBridge(): LoadoutBridge {
  if (!preload.bridge) throw new Error("The preload exposed no bridge.");
  return preload.bridge;
}

describe("Loadout bridge over IPC", () => {
  const sandbox = useCoreSandbox();

  it("reads the whole Library on either side of a queued Target change", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/tools", pdfToolsFiles, ["cursor"]);
    await sandbox.seedTargetFolder("cursor", "notes", { "SKILL.md": "mine" });
    openWindow({ ...echoingEngine(), ...sandbox.launchEngine() });
    const renderer = rendererBridge();
    const before = renderer.getLibraryOverview();
    const disable = renderer.setTargetEnabled("cursor", false);
    const after = renderer.getLibraryOverview();

    expect(await before).toMatchObject({
      enabledTargets: [{ id: "cursor" }],
      skills: [{ name: "pdf-tools", activeTargets: [{ copy: "synced" }] }],
      unmanagedSkills: [{ name: "notes", target: { id: "cursor" } }],
    });
    await disable;
    expect(await after).toMatchObject({
      enabledTargets: [],
      skills: [{ name: "pdf-tools", activeTargets: [{ copy: "not-checked" }] }],
      unmanagedSkills: [],
    });
  });

  it("distinguishes a skipped check from joining and completing a running check", async () => {
    openWindow({ ...echoingEngine(), ...sandbox.launchEngine() });
    const renderer = rendererBridge();
    expect(await renderer.checkForUpdates()).toEqual({ kind: "skipped" });
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    const response = delayBranchResponse(sandbox);
    const reopened = sandbox.launchEngine(undefined, () => 1_000);
    openWindow({ ...echoingEngine(), ...reopened });
    const scheduled = reopened.checkForUpdatesIfDue();
    await response.started;
    const state = await renderer.getUpdateCheckState();
    const manual = renderer.checkForUpdates();
    response.release();
    await scheduled;
    expect(state).toEqual({ kind: "running" });
    expect(await manual).toMatchObject({
      kind: "completed",
      checked: 1,
      applied: 0,
      available: 0,
      unavailable: 0,
      skills: [{ name: "pdf-tools", source: { repository: "acme/tools" } }],
    });
    expect(await renderer.getUpdateCheckState()).toEqual({
      kind: "waiting",
      reason: "cooldown",
      retryAt: 61_000,
    });
    expect(await renderer.checkForUpdates()).toEqual({ kind: "skipped" });
  });

  it("opens only the Managed Skill's GitHub Source through the preload", async () => {
    await sandbox.installSkill(
      "acme/tools",
      { "docs/PDF forms/SKILL.md": pdfToolsFiles["SKILL.md"] },
      []
    );
    openWindow({ ...echoingEngine(), ...sandbox.launchEngine() });
    const renderer = rendererBridge();
    await renderer.openSkillSource("pdf-tools");
    expect(sandbox.openedUrls).toEqual([
      "https://github.com/acme/tools/tree/main/docs/PDF%20forms",
    ]);
  });

  it.each([
    "http://github.com/acme/tools",
    "https://github.com.example.org/acme/tools",
    "https://github.com@evil.example/acme/tools",
    "https://github.com/another/repository",
    "file:///tmp/tools",
    "",
  ])(
    "refuses to open an invalid Source URL supplied during installation (%s)",
    async (url) => {
      sandbox.github.publish("acme/tools", { files: pdfToolsFiles });
      const engine = sandbox.launchEngine();
      openWindow({ ...echoingEngine(), ...engine });
      const renderer = rendererBridge();
      const { source } = await previewOnlySkill(engine, "acme/tools");
      await renderer.installSkills([
        { source: { ...source, url }, targetIds: [] },
      ]);
      await expect(renderer.openSkillSource("pdf-tools")).rejects.toThrow(
        /GitHub Source/
      );
      expect(sandbox.openedUrls).toEqual([]);
    }
  );

  it("reads and saves Appearance through the preload bridge", async () => {
    const engine = await withWindowAppearance(sandbox.launchEngine());
    openWindow({ ...echoingEngine(), ...engine });
    const renderer = rendererBridge();
    expect(await renderer.getAppearance()).toBe("system");
    // @ts-expect-error IPC input is not constrained by TypeScript.
    const invalid = renderer.setAppearance("auto");
    expect(nativeTheme.themeSource).toBe("system");
    await expect(invalid).rejects.toThrow("Invalid appearance.");
    await renderer.setAppearance("dark");
    expect(await renderer.getAppearance()).toBe("dark");
    expect(nativeTheme.themeSource).toBe("dark");
  });

  it("applies a valid Appearance before the save finishes and rolls back on failure", async () => {
    const engine = sandbox.launchEngine();
    await engine.setAppearance("light");
    let failSave!: (error: Error) => void;
    const pending = new Promise<void>((_resolve, reject) => {
      failSave = reject;
    });
    openWindow({
      ...echoingEngine(),
      ...(await withWindowAppearance({
        ...engine,
        setAppearance: () => pending,
      })),
    });
    const renderer = rendererBridge();
    expect(nativeTheme.themeSource).toBe("light");
    const change = renderer.setAppearance("dark");
    expect(nativeTheme.themeSource).toBe("dark");
    await expect(renderer.setAppearance("system")).rejects.toThrow(
      /in progress/
    );
    expect(nativeTheme.themeSource).toBe("dark");
    failSave(new Error("Disk full."));
    await expect(change).rejects.toThrow("Disk full.");
    expect(nativeTheme.themeSource).toBe("light");
  });

  it("answers every renderer bridge method with the main-process method of the same name", async () => {
    openWindow(echoingEngine());
    const renderer = rendererBridge();

    expect(Object.keys(renderer).toSorted()).toEqual(
      [...bridgeMethods, "onScheduledCheck", "platform"].toSorted()
    );
    for (const method of bridgeMethods) {
      const call = renderer[method] as (...args: unknown[]) => Promise<unknown>;
      await expect(call("first", 2)).resolves.toEqual({
        method,
        args: ["first", 2],
      });
    }
  });

  it("tells the renderer which side of the top bar the window controls use", () => {
    const expected = { darwin: "darwin", win32: "win32" }[
      process.platform as string
    ];
    expect(rendererBridge().platform).toBe(expected ?? "linux");
  });

  it("forwards only check feedback and stops when the Library unsubscribes", () => {
    const feedback = vi.fn<(result: ScheduledCheckResult) => void>();
    const unsubscribe = rendererBridge().onScheduledCheck(feedback);
    const failure = { kind: "error", message: "Offline" } as const;
    preload.events.get(scheduledCheckFinished)?.({ sender: "main" }, failure);
    unsubscribe();
    preload.events.get(scheduledCheckFinished)?.({ sender: "main" }, failure);
    expect(feedback.mock.calls).toEqual([[failure]]);
  });

  it("never exposes internal check methods to the renderer", () => {
    const engine = echoingEngine();
    const { channels } = openWindow(engine);

    expect(channels.toSorted()).toEqual(
      Object.values(loadoutBridgeChannels).toSorted()
    );
    expect(rendererBridge()).not.toHaveProperty("checkSkillForUpdate");
    expect(rendererBridge()).not.toHaveProperty("checkForUpdatesIfDue");
  });

  it.each([
    { sender: "a request without a frame", frame: () => null },
    {
      sender: "a subframe showing the renderer page",
      frame: () => ({ url: rendererUrl }),
    },
    {
      sender: "the main frame after it navigated away",
      frame: (mainFrame: { url: string }) => {
        mainFrame.url = "https://example.com/";
        return mainFrame;
      },
    },
  ])("refuses $sender", async ({ frame }) => {
    const engine = echoingEngine();
    const { mainFrame, send } = openWindow(engine);

    const senderFrame = frame(mainFrame);
    for (const method of bridgeMethods) {
      await expect(
        send(loadoutBridgeChannels[method], senderFrame)
      ).resolves.toEqual({
        ok: false,
        message: "This page cannot access Loadout.",
      });
      expect(engine[method]).not.toHaveBeenCalled();
    }
  });

  it("rejects in the renderer with the message of an error thrown in the main process", async () => {
    const engine = echoingEngine();
    vi.mocked(engine.listTargets).mockRejectedValue(
      new Error("Targets are unavailable.")
    );
    openWindow(engine);

    await expect(rendererBridge().listTargets()).rejects.toThrow(
      "Targets are unavailable."
    );
  });
});
