import { vi } from "vitest";

type FileSystem = typeof import("node:fs/promises");

const mocked = [
  "lstat",
  "open",
  "readdir",
  "readFile",
  "rename",
  "stat",
  "unlink",
  "writeFile",
] as const satisfies (keyof FileSystem)[];

// For `vi.mock`, which has to be in the test file itself. Everything still does
// the real thing until a test says otherwise.
export function mockFs(fs: FileSystem): FileSystem {
  const mocks = Object.fromEntries(
    mocked.map((name) => [
      name,
      vi.fn<() => unknown>(fs[name] as () => unknown),
    ])
  );
  return { ...fs, ...mocks };
}

// Goes back to the real thing, and forgets any calls.
export async function resetFsMocks() {
  const fs = await import("node:fs/promises");
  for (const name of mocked) vi.mocked(fs[name]).mockReset();
}
