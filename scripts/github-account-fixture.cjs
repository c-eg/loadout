// Preloaded with `-r` into the main process of a screenshot session, before the
// app runs, so every build's GitHub requests reach the local gateway in
// scripts/capture-screenshots.mjs, even when a build keeps its own reference
// to fetch. A fixture cipher replaces safeStorage, so a saved account never
// touches the real keychain. The app itself never reads this module's
// environment variable.
const gateway = process.env.LOADOUT_SCREENSHOT_GITHUB_GATEWAY;

if (gateway) {
  const { safeStorage } = require("electron");
  const send = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const response = await send(gateway, {
      method: "POST",
      redirect: "manual",
      signal: init.signal,
      body: JSON.stringify({
        url: String(input),
        method: init.method,
        headers: Object.fromEntries(new Headers(init.headers)),
        body: init.body == null ? undefined : String(init.body),
        redirect: init.redirect,
      }),
    });
    const failure = response.headers.get("x-fixture-error");
    if (failure !== null) throw new Error(decodeURIComponent(failure));
    return response;
  };

  const prefix = "loadout-screenshot-fixture:";
  const decrypt = (data) => data.toString("utf8").slice(prefix.length);
  Object.assign(safeStorage, {
    isEncryptionAvailable: () => true,
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (text) => Buffer.from(prefix + text),
    encryptStringAsync: async (text) => Buffer.from(prefix + text),
    decryptString: decrypt,
    decryptStringAsync: async (data) => ({
      result: decrypt(data),
      shouldReEncrypt: false,
    }),
  });
  globalThis.loadoutScreenshotGitHubFixture = true;
}
