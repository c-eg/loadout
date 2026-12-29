// Preloaded with `-r` into the main process before the app runs, so every GitHub
// request goes to the fake GitHub at this address, even when a build keeps its
// own reference to fetch. Loadout itself never reads this module's variables.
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

    if (!area) {
      throw new Error(`Unexpected request to ${origin}`);
    }

    // Neither raw files nor whatever a redirect leads to may get a token.
    if (
      new Headers(init.headers).has("authorization") &&
      (area !== "/api" || init.redirect !== "error")
    ) {
      throw new Error(`Unexpected token in a request to ${origin}`);
    }

    return send(gitHub + area + pathname + search, init);
  };

  // Loadout goes on looking after a GitHub CLI it can't use. It must never start
  // one that is really on this computer, which would hand over a real token.
  const { basename, dirname } = require("node:path");
  const childProcess = require("node:child_process");
  const { spawn } = childProcess;
  childProcess.spawn = (program, ...rest) => {
    if (
      /^gh(\.exe)?$/i.test(basename(program)) &&
      dirname(program) !== process.env.LOADOUT_FIXTURE_GH
    ) {
      throw new Error(`Only the fake GitHub CLI can run here, not ${program}.`);
    }

    return spawn(program, ...rest);
  };
  require("node:module").syncBuiltinESMExports();
  globalThis.loadoutGitHubFixture = true;
}
