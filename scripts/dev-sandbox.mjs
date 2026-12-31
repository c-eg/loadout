import { app } from "electron";
import { setTimeout as wait } from "node:timers/promises";
import "./github-fixture.cjs";
import "./sandbox-guard.cjs";

app.setPath("appData", process.env.LOADOUT_DEV_DATA);
app.setPath("userData", process.env.LOADOUT_DEV_DATA);

// Wrap the same local GitHub and CLI guard as the screenshot sessions.
if (process.env.LOADOUT_FIXTURE_GITHUB) {
  const { offline, troubles, flakyBlobs } = JSON.parse(
    process.env.LOADOUT_DEV_NETWORK
  );
  const failed = new Set();
  const request = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (offline) {
      throw new TypeError("fetch failed");
    }

    const { hostname, pathname } = new URL(url);
    const raw = hostname === "raw.githubusercontent.com";
    const repository = pathname
      .split("/")
      .slice(raw ? 1 : 2, raw ? 3 : 4)
      .join("/")
      .toLowerCase();

    switch (troubles[repository]) {
      case "offline":
        throw new TypeError("fetch failed");
      case "limited":
        return Response.json(
          { message: "API rate limit exceeded" },
          {
            status: 403,
            headers: { "retry-after": "60", "x-ratelimit-remaining": "0" },
          }
        );
      case "flaky":
        if (
          !failed.has(repository) &&
          (raw
            ? !pathname.endsWith("/SKILL.md")
            : pathname.includes("/git/blobs/") &&
              flakyBlobs.includes(pathname.split("/").at(-1)))
        ) {
          failed.add(repository);

          return new Response(null, { status: 500 });
        }

        break;
      case "slow":
        await wait(600);
    }

    return request(url, init);
  };
}

await import("../out/main/index.js");
