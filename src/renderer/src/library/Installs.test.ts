import { screen, waitFor, within } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import {
  collectionFiles,
  namedSkillFiles,
  pdfToolsFiles,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { politeRegion } from "../testing/announcements";
import {
  expectToast,
  findSkillRow,
  findSkills,
  openSkill,
  tab,
  waitForSwitch,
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
      await screen.findByRole("progressbar", { name: "Adding pdf-tools" })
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
        if (requests[0]!.source.repository === "acme/slides") {
          await first.waiting;
        }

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

          if (looks === undefined || ++looks === 2) {
            return overview;
          }

          const look = looks === 1 ? first : last;
          look.reached.release();
          await look.answer.waiting;

          if (look === first && what === "fails") {
            throw new Error("busy");
          }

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
