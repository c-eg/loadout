import { createServer } from "node:net";
import { app, type BrowserWindow } from "electron";

// Setup addresses every profile by PID. Reuse the tray's before-quit
// handler so pending writes drain even with Close to tray enabled.
export function quitWhenSetupAsks(window: BrowserWindow) {
  const shutdown = createServer((client) => {
    client.on("error", () => client.destroy());
    client.setTimeout(1000, () => client.destroy());
    client.once("data", (request) => {
      client.destroy();

      if (request[0] === 1) {
        app.quit();
      }
    });
  });
  // If the pipe is unavailable, setup offers manual exit.
  shutdown.on("error", () => shutdown.close());
  shutdown.listen("\\\\.\\pipe\\loadout-quit-" + process.pid);
  window.once("closed", () => shutdown.close());
}
