import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RuleTester } from "oxlint/plugins-dev";
import { afterAll, describe, it } from "vitest";
import plugin from "./lint-plugin";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
});
const options = [{ max: 3 }];

const folder = mkdtempSync(join(tmpdir(), "loadout-lint-"));
afterAll(() => rmSync(folder, { recursive: true }));

// Oxlint hands a rule the script, and the path of the whole component.
function component(name: string, script: string, template: string) {
  const filename = join(folder, `${name}.vue`);
  writeFileSync(filename, `<script>${script}</script>\n${template}`);

  return { code: script, filename, options };
}

tester.run("file-length", plugin.rules["file-length"], {
  valid: [
    { name: "a file at the limit", code: "a();\nb();\nc();\n", options },
    {
      name: "blank lines and comments on top of the limit",
      code: "// One\na();\n\n/*\n  Two\n\n*/\nb();\nc();\n",
      options,
    },
    {
      name: "a component at the limit, with comments",
      ...component("short", "\n// One\n", "<!-- Two\nthree -->\n<p />\n"),
    },
  ],
  invalid: [
    {
      name: "a file over the limit",
      code: "a();\nb();\nc();\nd();\n",
      options,
      errors: [
        {
          message:
            "4 lines of code is more than 3. Move a part with a purpose of its own into a named file.",
        },
      ],
    },
    {
      name: "code that shares its line with a comment",
      code: "a(); // One\n/* Two */ b();\nc();\nd(/*\n*/);\n",
      options,
      errors: 1,
    },
    {
      name: "a component with a long template",
      ...component("long", "a();", "<p />\n<p />\n<p />\n"),
      errors: 1,
    },
  ],
});

tester.run("script-length", plugin.rules["script-length"], {
  valid: [
    {
      name: "a short script beside a long template",
      ...component("template", "a();", "<p />\n<p />\n<p />\n"),
    },
  ],
  invalid: [
    {
      name: "a long script",
      ...component("script", "a();\nb();\nc();\nd();", ""),
      errors: 1,
    },
  ],
});

tester.run("no-ternary-condition", plugin.rules["no-ternary-condition"], {
  valid: ["a ? b : c;", "a ? f(b ? c : d) : e;", "f(a ? b : c) ? d : e;"],
  invalid: [{ code: "(a ? b : c) ? d : e;", errors: 1 }],
});

tester.run("no-asserted-function", plugin.rules["no-asserted-function"], {
  valid: [
    "const a = f(() => 1) as A;",
    "const a = { b: () => 1 } satisfies A;",
    "f((() => 1) as A);",
  ],
  invalid: [
    { code: "const a = (() => 1) as A;", errors: 1 },
    { code: "const a = (() => 1) satisfies A;", errors: 1 },
    { code: "const a = function () {} as unknown as A;", errors: 1 },
  ],
});
