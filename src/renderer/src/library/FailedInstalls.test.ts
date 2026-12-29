import { join } from "node:path";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { filesIn } from "../../../core/testing/folder-files";
import { gate } from "../../../core/testing/gate";
import {
  collectionFiles,
  namedSkillFiles,
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import {
  expectToast,
  findAddButton,
  findSkillRow,
  findSkills,
  tab,
} from "../testing/loadout-queries";
import {
  installSteps,
  rowNames,
  pendingRow,
  repositoryField,
  add,
  openLoadout,
} from "../testing/installs";

const sandbox = useCoreSandbox();
const { publishOne } = installSteps(sandbox);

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
      "Loadout couldn't add alpha and beta: Connection lost"
    );
    expect(screen.getAllByText(/Connection lost/)).toHaveLength(1);
    expect(tab("Library")).toHaveAccessibleDescription("Couldn’t add Skills");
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
        if (failing) {
          throw new Error("Folder unavailable");
        }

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
        if (failing) {
          throw new Error("Folder unavailable");
        }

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
        if (interfere) {
          await sandbox.seedTargetFolder("cursor", "pdf-tools", own);
        }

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
        if (requests[0]!.source.repository !== "acme/slides") {
          return engine.installSkills(requests);
        }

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
    ).toHaveTextContent("Loadout couldn't add slides: Connection interrupted");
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
