// Keep the real install and progress events, but hold each IPC result long
// enough to scan the corresponding screen before the next stage starts.
const { app } = require("electron");

app.on("web-contents-created", (_event, contents) => {
  const ipc = contents.ipc;
  const handle = ipc.handle.bind(ipc);
  let installed = false;
  ipc.handle = (channel, operation) => {
    handle(channel, async (...args) => {
      const result = operation(...args);

      if (channel === "loadout:install-skills") {
        installed = true;
      }

      if (
        channel === "loadout:find-placement-conflicts" ||
        channel === "loadout:install-skills" ||
        (installed && channel === "loadout:get-library-overview")
      ) {
        await new Promise((resolve) => app.once("resume-install", resolve));
      }

      return result;
    });
  };
});
