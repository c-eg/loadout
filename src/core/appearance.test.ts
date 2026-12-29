import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { useCoreSandbox } from "./testing/core-sandbox";

const sandbox = useCoreSandbox();

it("follows the system by default and remembers Appearance independently of Skill updates", async () => {
  const engine = sandbox.launchEngine();
  expect(await engine.getAppearance()).toBe("system");
  const updates = { frequency: "manual", autoApplyUpdates: true } as const;
  await engine.setUpdateSettings(updates);

  for (const appearance of ["light", "dark", "system"] as const) {
    await engine.setAppearance(appearance);
    expect(await sandbox.launchEngine().getAppearance()).toBe(appearance);
  }

  expect(await sandbox.launchEngine().getUpdateSettings()).toEqual(updates);
});

it("ignores damaged preferences at startup and rejects invalid choices without losing the saved one", async () => {
  const engine = sandbox.launchEngine();
  await engine.setAppearance("dark");
  // @ts-expect-error An IPC caller can send an arbitrary value.
  await expect(engine.setAppearance("auto")).rejects.toThrow(/appearance/i);
  expect(await engine.getAppearance()).toBe("dark");

  for (const data of ['{"appearance":"auto"}', "{"]) {
    await writeFile(join(sandbox.dataDir, "appearance.json"), data);
    expect(await sandbox.launchEngine().getAppearance()).toBe("system");
  }
});
