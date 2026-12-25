import userEvent from "@testing-library/user-event";
import { screen, within } from "@testing-library/vue";
import { describe, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { gate } from "../../../core/testing/gate";
import {
  collectionFiles,
  pdfToolsFiles,
  skillMarkdown,
  slidesFiles,
} from "../../../core/testing/skill-fixtures";
import { observeAnnouncements } from "../testing/announcements";
import { findSkills, openTool } from "../testing/loadout-queries";
import { renderLoadout } from "../testing/render-loadout";
import {
  addSkillsSteps,
  acmeSkillsFiles,
  checkbox,
  repositoryField,
} from "../testing/add-skills";

const sandbox = useCoreSandbox();
const { find } = addSkillsSteps(sandbox);

describe("finding Skills in a repository", () => {
  it.each([
    ["invalid input", "not a link", /enter a GitHub repository link/i],
    ["offline", "acme/tools", /check your internet connection/i],
    ["rate limit", "acme/tools", /rate limit.*wait a while/i],
  ] as const)("explains %s", async (failure, repository, reason) => {
    if (failure === "offline") await sandbox.github.close();
    if (failure === "rate limit") sandbox.github.simulateRateLimit();
    await find(repository);
    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
    expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();
    expect(repositoryField()).toHaveValue(repository);
  });

  it("doesn't suggest signing in where that isn't possible", async () => {
    sandbox.account.secretStore.isAvailable = async () => false;
    const user = await find("acme/missing");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout can’t see acme/missing. Check the spelling. Signing in to GitHub isn’t available on this computer, so only public repositories work."
    );
    expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();
    sandbox.github.simulateRateLimit();
    await user.type(repositoryField(), "{Enter}");
    await vi.waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/rate limit/i)
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent(/sign in/i);
  });

  it("returns to the field after a failure and forgets it once corrected", async () => {
    sandbox.github.publish("acme/tools", { files: pdfToolsFiles });
    const user = await find("https://github.com/acme/tool");
    const problem = await screen.findByRole("alert");
    const field = repositoryField();
    expect(problem).toHaveTextContent("Loadout can’t see acme/tool.");
    expect(field).toHaveAccessibleDescription(/check the spelling/);
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveFocus();
    await user.keyboard("{End}s");
    expect(problem).not.toBeInTheDocument();
    expect(field).not.toHaveAttribute("aria-invalid");
    expect(field).not.toHaveAttribute("aria-describedby");
    await user.keyboard("{Enter}");
    expect(
      await screen.findByRole("heading", { name: "1 new Skill" })
    ).toBeVisible();
    expect(field).toHaveFocus();
  });

  it("keeps what it found while the user looks at an AI tool", async () => {
    await sandbox.enableTargets("cursor");
    await sandbox.installSkill("acme/slides", slidesFiles, ["cursor"]);
    sandbox.github.publish("acme/tools", { files: pdfToolsFiles });
    const user = await find("acme/tools");
    await user.click(
      await screen.findByRole("checkbox", { name: "pdf-tools" })
    );
    await openTool(user, "Cursor");
    expect(
      screen.getByRole("heading", { level: 1, name: "Cursor" })
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Add Skills" }));
    expect(repositoryField()).toHaveValue("acme/tools");
    expect(checkbox("pdf-tools")).toBeChecked();
  });

  it("searches once at a time and announces what it found", async () => {
    sandbox.github.publish("acme/tools", {
      files: collectionFiles(["alpha", "beta"]),
    });
    const engine = sandbox.launchEngine();
    const pending = gate();
    const previewSource = vi.fn<typeof engine.previewSource>(async (source) => {
      await pending.waiting;
      return engine.previewSource(source);
    });
    renderLoadout({ ...engine, previewSource });
    await screen.findByRole("heading", { name: "Set up Loadout" });
    const messages = observeAnnouncements();
    const user = userEvent.setup();
    await findSkills(user, "acme/missing");
    const button = await screen.findByRole("button", { name: "Finding…" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    await user.click(button);
    expect(previewSource).toHaveBeenCalledTimes(1);
    pending.release();
    await screen.findByRole("alert");
    await user.clear(repositoryField());
    await user.type(repositoryField(), "acme/tools{Enter}");
    await screen.findByRole("heading", { name: "2 new Skills" });
    await vi.waitFor(() =>
      expect(messages).toEqual([
        "Looking for Skills…",
        "Looking for Skills…",
        "Found 2 new Skills.",
      ])
    );
  });

  it("never shows one repository's Skills as another's", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const engine = sandbox.launchEngine();
    const slow = gate();
    let hold = true;
    const user = await find("acme/skills", {
      ...engine,
      async previewSource(source) {
        if (hold) await slow.waiting;
        return engine.previewSource(source);
      },
    });
    // The user moved on before it was found.
    await user.clear(repositoryField());
    await user.type(repositoryField(), "studio/other");
    slow.release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("list", { name: "New Skills" })).toBeNull();
    expect(screen.getByRole("button", { name: "Find Skills" })).toBeEnabled();

    hold = false;
    await user.clear(repositoryField());
    await user.type(repositoryField(), "acme/skills{Enter}");
    expect(
      await screen.findByRole("heading", { name: "2 new Skills" })
    ).toBeVisible();
    // Typing something else keeps the user's place, and says whose they are.
    await user.click(checkbox("pdf-tools"));
    await user.type(repositoryField(), "-more");
    expect(
      screen.getByRole("heading", { name: "2 new Skills in acme/skills" })
    ).toBeVisible();
    expect(checkbox("pdf-tools")).toBeChecked();
  });

  it("explains a repository whose only Skill can't be used", async () => {
    sandbox.github.publish("acme/notes", {
      files: { "SKILL.md": skillMarkdown("name: notes") },
    });
    await find("acme/notes");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout couldn't find Skills there: SKILL.md frontmatter needs a description."
    );
  });

  it("looks only in a linked folder, and only on the default branch", async () => {
    sandbox.github.publish("acme/skills", { files: acmeSkillsFiles });
    const user = await find(
      "https://github.com/acme/skills/tree/main/skills/pdf-tools"
    );
    const pdf = within(
      await screen.findByRole("listitem", { name: "pdf-tools" })
    );
    expect(
      screen.queryByRole("checkbox", { name: "release-notes" })
    ).toBeNull();
    await user.click(pdf.getByRole("button", { name: "2 files in pdf-tools" }));
    expect(
      pdf.getByText("skills/pdf-tools", { selector: "code" })
    ).toBeVisible();
    expect(pdf.getByText("main", { selector: "code" })).toBeVisible();

    await user.clear(repositoryField());
    await user.type(
      repositoryField(),
      "https://github.com/acme/skills/tree/v1.0/skills/pdf-tools{Enter}"
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Loadout only installs Skills from acme/skills's default branch (main)."
    );
  });
});
