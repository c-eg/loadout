// Preloaded with `-r` into the main process before the app runs, so every GitHub
// request goes to the fake GitHub at this address, even when a build keeps its
// own reference to fetch. Loadout itself never reads this module's variable.
const gitHub = process.env.LOADOUT_FIXTURE_GITHUB;

if (gitHub) {
  const areas = {
    "https://api.github.com": "/api",
    "https://raw.githubusercontent.com": "/raw",
  };
  const send = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const { origin, pathname, search } = new URL(String(input));
    const area = areas[origin];
    if (!area) throw new Error(`Unexpected request to ${origin}`);
    // Neither raw files nor whatever a redirect leads to may get a token.
    if (
      new Headers(init.headers).has("authorization") &&
      (area !== "/api" || init.redirect !== "error")
    )
      throw new Error(`Unexpected token in a request to ${origin}`);
    return send(gitHub + area + pathname + search, init);
  };
  globalThis.loadoutGitHubFixture = true;
}
