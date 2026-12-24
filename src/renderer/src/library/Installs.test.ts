import { join } from "node:path";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import type { CoreEngine } from "../../../core/api";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  collectionFiles,
  namedSkillFiles,
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements, politeRegion } from "../testing/announcements";
import {
  expectToast,
  findAddButton,
  findSkillRow,
  findSkills,
  openSkill,
  tab,
  waitForSwitch,
} from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";

const sandbox = useCoreSandbox();

function rowNames() {
  return screen
    .getAllByRole("listitem")
    .filter((row) => row.dataset.skill)
    .map((row) => row.getAttribute("aria-label"));
}

function pendingRow(name: string) {
  return screen.findByRole("listitem", { name });
}

function repositoryField() {
  return screen.getByRole("textbox", { name: "GitHub repository" });
}

// Finds a repository, ticks every new Skill in it and adds them.
async function add(user: UserEvent, repository: string, ...tools: string[]) {
  await findSkills(user, repository);
  await screen.findByRole("heading", { name: /\d+ new Skill/ });
  const all = screen.queryByRole("checkbox", { name: "Select all new Skills" });
  await user.click(
    all ??
      within(screen.getByRole("list", { name: "New Skills" })).getByRole(
        "checkbox"
      )
  );
  for (const name of tools)
    await user.click(screen.getByRole("checkbox", { name }));
  await user.click(await findAddButton());
}

function openLoadout(engine: CoreEngine) {
  renderLoadout(engine);
  return userEvent.setup();
}

function publishOne(repository: string, files: Record<string, string>) {
  sandbox.github.publish(repository, { files });
}

describe("Skills on their way into the Library", () => {
  it("shows each one's progress in its row while the user carries on", async () => {
    await sandbox.enableTargets("claude-code");
    sandbox.github.publish("acme/skills", {
      files: {
        "alpha/SKILL.md": namedSkillFiles("alpha")["SKILL.md"],
        "beta/SKILL.md": namedSkillFiles("beta")["SKILL.md"],
        "beta/guide.md": "Guide",
      },
    });
    const engine = sandbox.launchEngine();
    const starting = gate();
    const downloading = gate();
    const saving = gate();
    const user = openLoadout({
      ...engine,
      async installSkills(requests, onProgress) {
        await starting.waiting;
        onProgress?.({
          kind: "downloading",
          skillIndex: 1,
          downloadedFiles: 2,
        });
        await downloading.waiting;
        onProgress?.({ kind: "placing" });
        await saving.waiting;
        return engine.installSkills(requests);
      },
    });
    await add(user, "acme/skills", "Claude Code");
    const beta = await pendingRow("Adding beta");
    expect(rowNames()).toEqual(["Adding alpha", "Adding beta"]);
    expect(beta).toHaveAccessibleDescription("Starting…");
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 })).toHaveFocus()
    );
    starting.release();
    const bar = await within(beta).findByRole("progressbar", {
      name: "Files downloaded for beta",
    });
    expect(bar).toHaveAttribute("max", "2");
    expect(bar).toHaveAttribute("value", "1");
    expect(beta).toHaveTextContent("50%");
    expect(await pendingRow("Adding alpha")).toHaveTextContent("Downloaded");
    expect(politeRegion()).toHaveTextContent("Downloading beta (2 of 2)");
    expect(screen.getByRole("button", { name: "Add Skills" })).toBeEnabled();
    downloading.release();
    await waitFor(() =>
      expect(beta).toHaveTextContent("Saving to Library and Claude Code…")
    );
    expect(bar).not.toBeInTheDocument();
    saving.release();
    await expectToast("Added 2 Skills to your Library.");
    expect(rowNames()).toEqual(["alpha", "beta"]);
  });

  it("keeps a new Skill's place in the list while it installs and after", async () => {
    await sandbox.installSkill("acme/tools", pdfToolsFiles, []);
    await sandbox.installSkill("acme/tools", slidesFiles, []);
    publishOne("acme/tools", namedSkillFiles("release"));
    const engine = sandbox.launchEngine();
    const pending = gate();
    const user = openLoadout({
      ...engine,
      async installSkills(requests) {
        await pending.waiting;
        return engine.installSkills(requests);
      },
    });
    await add(user, "acme/tools");
    await pendingRow("Adding release");
    expect(rowNames()).toEqual(["pdf-tools", "Adding release", "slides"]);
    pending.release();
    await findSkillRow("release");
    expect(rowNames()).toEqual(["pdf-tools", "release", "slides"]);
  });

  it("shows progress in the top bar from other screens without taking focus", async () => {
    publishOne("acme/pdf-tools", pdfToolsFiles);
    const engine = sandbox.launchEngine();
    const pending = gate();
    const user = openLoadout({
      ...engine,
      async installSkills(requests, onProgress) {
        onProgress?.({
          kind: "downloading",
          skillIndex: 0,
          downloadedFiles: 1,
        });
        await pending.waiting;
        return engine.installSkills(requests);
      },
    });
    await add(user, "acme/pdf-tools");
    await user.click(tab("Settings"));
    const frequency = await screen.findByRole("combobox", {
      name: "Check for new versions",
    });
    frequency.focus();
    expect(
      await screen.findByRole("progressbar", { name: "Installing pdf-tools" })
    ).toHaveAttribute("value", "1");
    pending.release();
    await expectToast("Added pdf-tools to your Library.");
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(frequency).toHaveFocus();
  });

  it("doesn't offer a Skill that is already on its way", async () => {
    publishOne("acme/pdf-tools", pdfToolsFiles);
    sandbox.github.publish("acme/skills", {
      files: collectionFiles(["pdf-tools", "alpha", "beta"]),
    });
    const engine = sandbox.launchEngine();
    const first = gate();
    const user = openLoadout({
      ...engine,
      async installSkills(requests) {
        await first.waiting;
        return engine.installSkills(requests);
      },
    });
    await add(user, "acme/pdf-tools");
    await findSkills(user, "acme/skills");
    await user.click(
      await screen.findByRole("checkbox", { name: "Select all new Skills" })
    );
    expect(screen.queryByRole("checkbox", { name: "pdf-tools" })).toBeNull();
    expect(screen.getByText("2 selected")).toBeVisible();
    first.release();
    await expectToast("Added pdf-tools to your Library.");
  });

  it("queues another repository and leaves a later search alone as they finish", async () => {
    publishOne("acme/slides", slidesFiles);
    publishOne("acme/pdf-tools", pdfToolsFiles);
    const engine = sandbox.launchEngine();
    const first = gate();
    const user = openLoadout({
      ...engine,
      async installSkills(requests, onProgress) {
        if (requests[0]!.source.repository === "acme/slides")
          await first.waiting;
        return engine.installSkills(requests, onProgress);
      },
    });
    await add(user, "acme/slides");
    await add(user, "acme/pdf-tools");
    expect(await pendingRow("Adding pdf-tools")).toHaveAccessibleDescription(
      "Waiting"
    );
    await user.click(screen.getByRole("button", { name: "acme/slides" }));
    await user.click(screen.getByRole("button", { name: "Add Skills" }));
    await user.type(repositoryField(), "acme/docs");
    first.release();
    await expectToast("Added pdf-tools to your Library.");
    expect(repositoryField()).toHaveFocus();
    expect(repositoryField()).toHaveValue("acme/docs");
    await user.click(screen.getByRole("button", { name: "All Skills" }));
    expect(await findSkillRow("pdf-tools")).toBeVisible();
    expect(screen.getByRole("button", { name: "acme/slides" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
  });

  it("finishes behind a question without answering it", async () => {
    await sandbox.installSkill("acme/slides", slidesFiles, []);
    publishOne("acme/pdf-tools", pdfToolsFiles);
    const engine = sandbox.launchEngine();
    const pending = gate();
    const user = openLoadout({
      ...engine,
      async installSkills(requests) {
        await pending.waiting;
        return engine.installSkills(requests);
      },
    });
    await add(user, "acme/pdf-tools");
    await openSkill(user, "slides");
    await user.click(
      screen.getByRole("button", { name: /^Remove from Library/ })
    );
    const dialog = await screen.findByRole("alertdialog");
    pending.release();
    await waitFor(async () =>
      expect(await engine.listLibrarySkills()).toHaveLength(2)
    );
    expect(dialog).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "All Skills" }));
    expect(await findSkillRow("pdf-tools")).toBeVisible();
  });

  it.each(["ends well", "fails"])(
    "keeps one that arrives while an older look at the Library is under way, which then %s",
    async (what) => {
      await sandbox.enableTargets("cursor");
      await sandbox.installSkill("acme/slides", slidesFiles, []);
      publishOne("acme/pdf-tools", pdfToolsFiles);
      const engine = sandbox.launchEngine();
      const installing = gate();
      // The look after turning a Skill on, and the one after the Skill arrives.
      const first = { reached: gate(), answer: gate() };
      const last = { reached: gate(), answer: gate() };
      let looks: number | undefined;
      const user = openLoadout({
        ...engine,
        async installSkills(requests) {
          await installing.waiting;
          return engine.installSkills(requests);
        },
        async getLibraryOverview() {
          const overview = await engine.getLibraryOverview();
          if (looks === undefined || ++looks === 2) return overview;
          const look = looks === 1 ? first : last;
          look.reached.release();
          await look.answer.waiting;
          if (look === first && what === "fails") throw new Error("busy");
          return overview;
        },
      });
      await add(user, "acme/pdf-tools");
      await openSkill(user, "slides");
      looks = 0;
      await user.click(screen.getByRole("switch", { name: "Cursor" }));
      await first.reached.waiting;
      installing.release();
      await expectToast("Added pdf-tools to your Library.");
      first.answer.release();
      await last.reached.waiting;
      await user.click(screen.getByRole("button", { name: "All Skills" }));
      expect(await findSkillRow("pdf-tools")).toBeVisible();
      last.answer.release();
      await openSkill(user, "slides");
      await waitForSwitch("Cursor", "on");
    }
  );
});

describe("when Skills can't be added", () => {
  it("keeps the failure in the list until the user dismisses it", async () => {
    await sandbox.installSkill("studio/slides", slidesFiles, []);
    sandbox.github.publish("acme/skills", {
      files: collectionFiles(["alpha", "beta"]),
    });
    const download = gate();
    const user = openLoadout({
      ...sandbox.launchEngine(),
      async installSkills() {
        await download.waiting;
        throw new Error("Connection lost");
      },
    });
    await add(user, "acme/skills");
    await pendingRow("Adding beta");
    download.release();
    // Said once, on the first of them.
    const alpha = await pendingRow("Failed to add alpha");
    expect(within(alpha).getByRole("alert")).toHaveTextContent(
      "Loadout couldn't install alpha and beta: Connection lost"
    );
    expect(screen.getAllByText(/Connection lost/)).toHaveLength(1);
    expect(tab("Library")).toHaveAccessibleDescription("Installation failed");
    // Moving the explanation to a row that is shown isn't news.
    await user.type(screen.getByRole("searchbox"), "beta");
    expect(screen.getByText(/Connection lost/)).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    await user.clear(screen.getByRole("searchbox"));

    await user.click(screen.getByRole("button", { name: "Try again: alpha" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Connection lost");
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "All Skills" }));
    expect(screen.getByText(/Connection lost/)).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Dismiss: alpha, beta" })
    );
    expect(screen.queryByText(/Connection lost/)).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(tab("Library")).not.toHaveAccessibleDescription();
  });

  it("tries again with the same choices, which the user can change", async () => {
    await sandbox.enableTargets("claude-code", "cursor");
    sandbox.github.publish("acme/skills", {
      files: {
        "beta/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
        "stable/pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"],
        "slides/SKILL.md": slidesFiles["SKILL.md"],
      },
    });
    const engine = sandbox.launchEngine();
    let failing = true;
    const user = openLoadout({
      ...engine,
      async installSkills(requests, onProgress) {
        if (failing) throw new Error("Folder unavailable");
        return engine.installSkills(requests, onProgress);
      },
    });
    await findSkills(user, "acme/skills");
    await user.click(
      await screen.findByRole("checkbox", { name: "pdf-tools" })
    );
    await user.click(screen.getByRole("radio", { name: /^stable/ }));
    await user.click(screen.getByRole("checkbox", { name: "Claude Code" }));
    await user.click(screen.getByRole("checkbox", { name: "Cursor" }));
    await user.click(await findAddButton());
    await user.click(
      await screen.findByRole("button", { name: "Try again: pdf-tools" })
    );
    expect(repositoryField()).toHaveValue("acme/skills");
    expect(screen.getByRole("alert")).toHaveTextContent("Folder unavailable");
    expect(screen.getByRole("radio", { name: /^stable/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "slides" })).not.toBeChecked();
    const cursor = screen.getByRole("checkbox", { name: "Cursor" });
    expect(cursor).toBeChecked();
    await user.click(cursor);
    // Changing something answers the problem.
    expect(screen.queryByRole("alert")).toBeNull();
    failing = false;
    await user.click(await findAddButton());
    await expectToast("Added pdf-tools to your Library.");
    expect(rowNames()).toEqual(["pdf-tools"]);
    expect(await engine.listLibrarySkills()).toMatchObject([
      {
        source: { path: "stable/pdf-tools" },
        activeTargets: [{ id: "claude-code" }],
      },
    ]);
  });

  it("doesn't mistake a failed Skill for one in the Library, or lose it to another install", async () => {
    sandbox.github.publish("acme/skills", {
      files: collectionFiles(["alpha", "gamma"]),
    });
    publishOne("studio/slides", slidesFiles);
    const engine = sandbox.launchEngine();
    let failing = true;
    const user = openLoadout({
      ...engine,
      async installSkills(requests, onProgress) {
        if (failing) throw new Error("Folder unavailable");
        return engine.installSkills(requests, onProgress);
      },
    });
    await findSkills(user, "acme/skills");
    await user.click(await screen.findByRole("checkbox", { name: "alpha" }));
    await user.click(await findAddButton());
    await pendingRow("Failed to add alpha");
    failing = false;

    await findSkills(user, "acme/skills");
    expect(
      await screen.findByText("1 couldn’t be added earlier")
    ).toBeVisible();
    expect(screen.queryByText(/already in your Library/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "All Skills" }));

    // Using its page for something else leaves it to be tried again.
    await user.click(screen.getByRole("button", { name: "Try again: alpha" }));
    await user.clear(repositoryField());
    await user.type(repositoryField(), "studio/slides{Enter}");
    await user.click(await screen.findByRole("checkbox", { name: "slides" }));
    await user.click(await findAddButton());
    await expectToast("Added slides to your Library.");
    expect(await pendingRow("Failed to add alpha")).toBeVisible();
    expect(await engine.listLibrarySkills()).toMatchObject([
      { name: "slides" },
    ]);
  });

  it("doesn't count it among the ones a repository has in the Library", async () => {
    await sandbox.installSkill("acme/skills", namedSkillFiles("alpha"), []);
    sandbox.github.publish("acme/skills", {
      files: collectionFiles(["alpha", "gamma"]),
    });
    const user = openLoadout({
      ...sandbox.launchEngine(),
      installSkills: () => Promise.reject(new Error("Folder unavailable")),
    });
    await add(user, "acme/skills");
    await pendingRow("Failed to add gamma");
    await user.type(screen.getByRole("searchbox"), "acme");
    expect(rowNames()).toEqual(["alpha", "Failed to add gamma"]);
    expect(screen.getByText("1 of 1 Skill")).toBeVisible();
  });

  it("leaves a folder that arrived during the download alone and retries the same version", async () => {
    await sandbox.enableTargets("cursor");
    publishOne("acme/pdf-tools", pdfToolsFiles);
    const engine = sandbox.launchEngine();
    const own = { "SKILL.md": "late local Skill" };
    let interfere = true;
    const user = openLoadout({
      ...engine,
      async installSkills(requests, onProgress) {
        if (interfere)
          await sandbox.seedTargetFolder("cursor", "pdf-tools", own);
        interfere = false;
        return engine.installSkills(requests, onProgress);
      },
    });
    await add(user, "acme/pdf-tools", "Cursor");
    const failed = await pendingRow("Failed to add pdf-tools");
    expect(within(failed).getByRole("alert")).toHaveTextContent(
      "Cursor already has"
    );
    const folder = sandbox.skillFolderIn("cursor", "pdf-tools");
    expect(await filesIn(folder)).toEqual(own);
    publishOne("acme/pdf-tools", slidesFiles);
    await user.click(
      screen.getByRole("button", { name: "Try again: pdf-tools" })
    );
    const keep = await screen.findByRole("radio", { name: "Keep it" });
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    await user.click(keep);
    await user.click(await findAddButton());
    await findSkillRow("pdf-tools");
    expect(
      await filesIn(join(sandbox.dataDir, "library", "pdf-tools"))
    ).toEqual(pdfToolsFiles);
    expect(await filesIn(folder)).toEqual(own);
  });

  it("keeps a failed row in place when the next repository succeeds", async () => {
    publishOne("acme/slides", slidesFiles);
    publishOne("acme/pdf-tools", pdfToolsFiles);
    const engine = sandbox.launchEngine();
    const first = gate();
    const user = openLoadout({
      ...engine,
      async installSkills(requests) {
        if (requests[0]!.source.repository !== "acme/slides")
          return engine.installSkills(requests);
        await first.waiting;
        throw new Error("Unavailable");
      },
    });
    await add(user, "acme/slides");
    await add(user, "acme/pdf-tools");
    // acme/pdf-tools comes first, although it was queued second.
    await pendingRow("Adding pdf-tools");
    expect(rowNames()).toEqual(["Adding pdf-tools", "Adding slides"]);
    first.release();
    await findSkillRow("pdf-tools");
    expect(rowNames()).toEqual(["pdf-tools", "Failed to add slides"]);
  });

  it("says so in a notification when the row isn't on screen", async () => {
    publishOne("acme/slides", slidesFiles);
    const first = gate();
    const user = openLoadout({
      ...sandbox.launchEngine(),
      async installSkills() {
        await first.waiting;
        throw new Error("Connection interrupted");
      },
    });
    await add(user, "acme/slides");
    await pendingRow("Adding slides");
    await user.click(screen.getByRole("button", { name: "Add Skills" }));
    await user.type(repositoryField(), "acme/docs");
    first.release();
    expect(
      await within(
        await screen.findByRole("region", { name: "Notifications" })
      ).findByRole("alert")
    ).toHaveTextContent(
      "Loadout couldn't install slides: Connection interrupted"
    );
    expect(repositoryField()).toHaveFocus();
    expect(repositoryField()).toHaveValue("acme/docs");
    await user.click(screen.getByRole("button", { name: "All Skills" }));
    await user.click(screen.getByRole("button", { name: "Try again: slides" }));
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
    expect(repositoryField()).toHaveValue("acme/slides");
  });

  it("shows what was added even if the Library can't be read again yet", async () => {
    publishOne("acme/pdf-tools", pdfToolsFiles);
    const engine = sandbox.launchEngine();
    let reads = 0;
    const user = openLoadout({
      ...engine,
      getLibraryOverview: () =>
        ++reads === 1
          ? engine.getLibraryOverview()
          : Promise.reject(new Error("disk read failed")),
    });
    const messages = observeAnnouncements();
    await add(user, "acme/pdf-tools");
    await expectToast("Added pdf-tools to your Library.");
    expect(await findSkillRow("pdf-tools")).toBeVisible();
    expect(messages.join(" ")).not.toContain("failed");
  });
});
