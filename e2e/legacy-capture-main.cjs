// Stands in for Loadout builds from before #79, which kept their profile in
// userData itself, so screenshot tests cover withBuiltRef launches of those
// builds without building another checkout. Like them it pauses a Target whose
// Skills Folder overlaps the profile, and otherwise installs into both.
const { mkdirSync, writeFileSync } = require("node:fs");
const { homedir } = require("node:os");
const { dirname, isAbsolute, join, relative } = require("node:path");
const { app, BrowserWindow } = require("electron");

const dataDir = app.getPath("userData");
const skillsFolder = join(homedir(), ".claude", "skills");

function contains(parent, child) {
  const path = relative(parent, child);

  return !path.startsWith("..") && !isAbsolute(path);
}

const paused =
  contains(dataDir, skillsFolder) || contains(skillsFolder, dataDir);

function writeSkill(folder, files) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), content);
  }
}

globalThis.legacyLoadout = {
  status: () => ({ dataDir, target: { skillsFolder, paused } }),
  install(name, files) {
    writeSkill(join(dataDir, "library", name), files);

    if (!paused) {
      writeSkill(join(skillsFolder, name), files);
    }
  },
};

void app.whenReady().then(() => {
  const window = new BrowserWindow({ show: false });
  void window.loadURL("data:text/html,<title>Loadout</title>");
});
