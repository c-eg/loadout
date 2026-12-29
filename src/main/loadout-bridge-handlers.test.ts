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
  checkFinished,
  gitHubStatusChanged,
  type InstallProgress,
  type UpdateProgress,
  type LibraryOverview,
  type LoadoutBridge,
  type LoadoutOperations,
  installSkillsForRenderer,
  methodsWithProgress,
  previewSourceForRenderer,
} from "../shared/loadout-bridge";
import { registerLoadoutBridgeHandlers } from "./loadout-bridge-handlers";
import { withWindowAppearance } from "./window-appearance";

function isCursorEnabled({ targets }: LibraryOverview) {
  return targets.find(({ id }) => id === "cursor")?.enabled;
}

type Listener = (
  event: { senderFrame: unknown },
  ...args: unknown[]
) => Promise<unknown>;

type EventListener = (event: unknown, result: unknown) => void;
const preload = vi.hoisted(() => ({
  bridge: undefined as LoadoutBridge | undefined,
  events: new Map<string, EventListener>(),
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
    on(channel: string, listener: EventListener) {
      preload.events.set(channel, listener);
    },
    off(channel: string, listener: EventListener) {
      if (preload.events.get(channel) === listener) {
        preload.events.delete(channel);
      }
    },
    invoke(channel: string, ...args: unknown[]) {
      if (!preload.invoke) {
        throw new Error("No window is open.");
      }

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
    checkForUpdatesIfDue: vi.fn<() => Promise<boolean>>(async () => true),
  } as unknown as LoadoutOperations & {
    checkForUpdatesIfDue(): Promise<boolean>;
  };
}

function openWindow(bridge: LoadoutOperations) {
  const mainFrame = {
    url: rendererUrl,
    send(channel: string, value: unknown) {
      preload.events.get(channel)?.({ sender: "main" }, value);
    },
  };
  const listeners = new Map<string, Listener>();
  const contents = {
    mainFrame,
    isDestroyed: () => false,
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

    if (!listener) {
      throw new Error(`Nothing handles ${channel}.`);
    }

    return listener({ senderFrame }, ...structuredClone(args));
  }

  const answers: unknown[] = [];
  preload.invoke = async (channel, ...args) => {
    const answer = await send(channel, mainFrame, ...args);
    answers.push(answer);

    return answer;
  };

  return { mainFrame, channels: [...listeners.keys()], send, answers };
}

function rendererBridge(): LoadoutBridge {
  if (!preload.bridge) {
    throw new Error("The preload exposed no bridge.");
  }

  return preload.bridge;
}

describe("Loadout bridge over IPC", () => {
  const sandbox = useCoreSandbox();

  it("finishes installing when the frame stops accepting progress", async () => {
    sandbox.github.publish("acme/tools", { files: pdfToolsFiles });
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(engine, "acme/tools");
    const { mainFrame } = openWindow({ ...echoingEngine(), ...engine });
    mainFrame.send = () => {
      throw new Error("Frame disposed");
    };
    const installed = await rendererBridge().installSkills(
      [{ source, targetIds: [] }],
      () => {}
    );
    expect(installed).toMatchObject([{ name: "pdf-tools" }]);
    expect(preload.events.size).toBe(0);
  });

  it("forwards progress only to the requesting call and cleans up after failure", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    const engine = sandbox.launchEngine();
    const { source } = await previewOnlySkill(engine, "acme/tools");
    const files = { ...pdfToolsFiles, "new.txt": "new" };
    const { commitSha } = sandbox.github.publish("acme/tools", { files });
    await engine.checkForUpdates();
    openWindow({ ...echoingEngine(), ...engine });
    const renderer = rendererBridge();
    const updated: UpdateProgress[] = [];
    const failed: InstallProgress[] = [];
    const update = renderer.updateSkills(
      [{ skillName: "pdf-tools", commitSha }],
      (step) => updated.push(step)
    );
    const missing = renderer.installSkills(
      [{ source: { ...source, treeSha: "missing" }, targetIds: [] }],
      (step) => failed.push(step)
    );
    await expect(missing).rejects.toThrow("couldn't find the files");
    await update;
    expect(updated).toHaveLength(5);
    expect(updated.at(-1)).toEqual({ kind: "placing" });
    expect(failed).toEqual([
      { kind: "downloading", skillIndex: 0, downloadedFiles: 0 },
    ]);
    expect(preload.events.size).toBe(0);
  });

  it("reads the whole Library on either side of a queued Target change", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/tools", pdfToolsFiles, ["cursor"]);
    await sandbox.seedTargetFolder("cursor", "notes", { "SKILL.md": "mine" });
    openWindow({ ...echoingEngine(), ...sandbox.launchEngine() });
    const renderer = rendererBridge();
    const before = renderer.getLibraryOverview();
    const disable = renderer.setTargetEnabled("cursor", false);
    const after = renderer.getLibraryOverview();

    expect(isCursorEnabled(await before)).toBe(true);
    expect(await before).toMatchObject({
      skills: [{ name: "pdf-tools", activeTargets: [{ copy: "synced" }] }],
      unmanagedSkills: [{ name: "notes", target: { id: "cursor" } }],
    });
    await disable;
    expect(isCursorEnabled(await after)).toBe(false);
    expect(await after).toMatchObject({
      skills: [{ name: "pdf-tools", activeTargets: [{ copy: "not-checked" }] }],
      unmanagedSkills: [],
    });
  });

  it("distinguishes a skipped check from joining and completing a running check", async () => {
    openWindow({ ...echoingEngine(), ...sandbox.launchEngine() });
    const renderer = rendererBridge();
    expect(await renderer.checkForUpdates()).toMatchObject({
      kind: "skipped",
      reason: "no-skills",
    });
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
      lastCheckedAt: 1_000,
    });
    expect(await renderer.checkForUpdates()).toMatchObject({
      kind: "skipped",
      reason: "waiting",
    });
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

  it("connects to GitHub CLI without a token ever reaching the renderer", async () => {
    sandbox.github.publish("acme/private", {
      files: pdfToolsFiles,
      private: true,
    });
    const engine = sandbox.launchEngine();
    const { answers } = openWindow({ ...echoingEngine(), ...engine });
    const renderer = rendererBridge();
    const connected = { kind: "connected", login: "octocat" };
    expect(await renderer.getGitHubStatus()).toEqual({ kind: "disconnected" });
    expect(await renderer.connectGitHub()).toEqual(connected);
    expect(await renderer.previewSource("acme/private")).toMatchObject({
      repository: "acme/private",
    });
    sandbox.github.rejectToken("gho_fixture");
    await expect(renderer.previewSource("acme/private")).rejects.toThrow(
      /no longer accepts/
    );
    expect(await renderer.retryGitHub()).toMatchObject({
      kind: "needs-attention",
      login: "octocat",
    });
    expect(await renderer.disconnectGitHub()).toEqual({ kind: "disconnected" });
    expect(answers).toHaveLength(6);
    expect(JSON.stringify(answers)).not.toContain("gho_");
  });

  it("carries single sign-on across as something the user can act on", async () => {
    sandbox.github.publish("acme/tools", {
      files: pdfToolsFiles,
      private: true,
    });
    const engine = sandbox.launchEngine();
    await engine.connectGitHub();
    const { source } = await previewOnlySkill(engine, "acme/tools");
    openWindow({
      ...echoingEngine(),
      ...engine,
      previewSource: previewSourceForRenderer(engine),
      installSkills: installSkillsForRenderer(engine),
    });
    const url = "https://github.com/orgs/acme/sso?authorization_request=A";
    sandbox.github.requireSso("acme", `required; url=${url}`);
    const required = {
      kind: "sso-required",
      message: expect.stringMatching(/^acme uses SAML single sign-on\./),
      ssoUrl: url,
    };
    const renderer = rendererBridge();
    expect(await renderer.previewSource("acme/tools")).toEqual(required);
    expect(
      await renderer.installSkills([{ source, targetIds: [] }], () => {})
    ).toEqual(required);
  });

  it("opens only pages of GitHub and its CLI", async () => {
    openWindow({ ...echoingEngine(), ...sandbox.launchEngine() });
    const renderer = rendererBridge();
    const sso = "https://github.com/orgs/acme/sso?authorization_request=A";
    const pages = ["https://cli.github.com/", sso];

    for (const page of pages) {
      await renderer.openGitHubPage(page);
    }

    for (const url of [
      "http://github.com/orgs/acme/sso",
      "https://github.com.example.org/",
      "https://github.com@evil.example/",
      "https://user:password@github.com/",
      "https://github.com:8443/",
      "https://api.github.com/user",
      "javascript:alert(1)",
      null,
    ]) {
      await expect(renderer.openGitHubPage(url as string)).rejects.toThrow(
        "Loadout only opens pages on GitHub."
      );
    }

    expect(sandbox.openedUrls).toEqual(pages);
  });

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
      [
        ...bridgeMethods,
        "getZoomFactor",
        "onNavigate",
        "onCheckFinished",
        "onGitHubStatusChange",
        "platform",
      ].toSorted()
    );

    for (const method of bridgeMethods) {
      const call = renderer[method] as (...args: unknown[]) => Promise<unknown>;
      const args = ["first", 2];

      if (methodsWithProgress.some((name) => name === method)) {
        args.pop();
      }

      await expect(call(...args)).resolves.toEqual({ method, args });
    }
  });

  it("tells the renderer which side of the top bar the window controls use", () => {
    const expected = { darwin: "darwin", win32: "win32" }[
      process.platform as string
    ];
    expect(rendererBridge().platform).toBe(expected ?? "linux");
  });

  it.each([
    {
      channel: checkFinished,
      subscribe: "onCheckFinished",
      value: { kind: "error", message: "Offline" },
    },
    {
      channel: gitHubStatusChanged,
      subscribe: "onGitHubStatusChange",
      value: { kind: "disconnected" },
    },
  ] as const)(
    "forwards only the value through $subscribe, until it stops",
    ({ channel, subscribe, value }) => {
      const heard = vi.fn<(value: unknown) => void>();
      const stop = rendererBridge()[subscribe](heard);
      preload.events.get(channel)?.({ sender: "main" }, value);
      stop();
      preload.events.get(channel)?.({ sender: "main" }, value);
      expect(heard.mock.calls).toEqual([[value]]);
    }
  );

  it("never exposes internal check methods to the renderer", () => {
    const engine = echoingEngine();
    const { channels } = openWindow(engine);

    expect(channels.toSorted()).toEqual(
      Object.values(loadoutBridgeChannels).toSorted()
    );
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
