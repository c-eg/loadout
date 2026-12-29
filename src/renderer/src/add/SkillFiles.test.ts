import { screen, within } from "@testing-library/vue";
import { expect, it } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import { skillMarkdown } from "../../../core/testing/skill-fixtures";
import { addSkillsSteps } from "../testing/add-skills";

const sandbox = useCoreSandbox();
const { find } = addSkillsSteps(sandbox);

const publishFiles = {
  "SKILL.md": skillMarkdown("name: publish\ndescription: Publish a draft."),
  "constructor/notes.md": "# Notes",
  "install.sh": "echo install",
  "scripts/build/ebook.py": "print('ebook')",
  "scripts/check.sh": "echo check",
  "scripts/readme.md": "# Scripts",
  "templates/build/cover.html": "<p>Cover</p>",
};

async function openFiles(repository: string, name: string) {
  const user = await find(repository);
  const skill = within(await screen.findByRole("listitem", { name }));
  await user.click(skill.getByRole("button", { name: /files? in / }));

  return skill.getByRole("list", { name: "Files" });
}

// What a list holds, with the files in each folder set in below it.
function outline(list: HTMLElement, indent = ""): string[] {
  return within(list)
    .getAllByRole("listitem")
    .filter((item) => item.parentElement === list)
    .flatMap((item) => {
      const inside = within(item).queryAllByRole("list")[0];
      const name = item.querySelector("code")!.textContent;

      if (inside) {
        return [`${indent}${name}/`, ...outline(inside, indent + "  ")];
      }

      const label = within(item).queryByText("Script") ? " (Script)" : "";

      return [indent + name + label];
    });
}

it("shows a Skill's files in their folders and labels each script", async () => {
  sandbox.github.publish("acme/publish", { files: publishFiles });
  expect(outline(await openFiles("acme/publish", "publish"))).toEqual([
    "SKILL.md",
    "constructor/",
    "  notes.md",
    "install.sh (Script)",
    "scripts/",
    "  build/",
    "    ebook.py (Script)",
    "  check.sh (Script)",
    // Anything in a scripts folder counts, whatever it's called.
    "  readme.md (Script)",
    "templates/",
    "  build/",
    "    cover.html",
  ]);
});
