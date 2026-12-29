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

const folder = mkdtempSync(join(tmpdir(), "loadout-lint-"));
afterAll(() => rmSync(folder, { recursive: true }));

function component(name: string, source: string) {
  const filename = join(folder, `${name}.vue`);
  writeFileSync(filename, source);

  return filename;
}

function atMost(max: number) {
  return { options: [{ max }] };
}

function counted(lines: number, max: number) {
  return {
    ...atMost(max),
    errors: [
      {
        message: `${lines} lines of code is more than ${max}. Move a part with a purpose of its own into a named file.`,
      },
    ],
  };
}

// 13 lines of code, 4 of them in the scripts.
const twoScripts = component(
  "TwoScripts",
  `<script lang="ts">
// One
export const a = 1;
</script>

<script setup lang="ts">
/*
  Two
*/
a();
b(); // Three
c("<!-- not a comment -->");
</script>

<template>
  <!-- Four
  five -->
  <p />
</template>

<style>
/* Six */
</style>
`
);
const first = "// One\nexport const a = 1;\n";
const second = `/*\n  Two\n*/\na();\nb(); // Three\nc("<!-- not a comment -->");\n`;

tester.run("file-length", plugin.rules["file-length"], {
  valid: [
    { name: "a file at the limit", code: "a();\nb();\nc();\n", ...atMost(3) },
    {
      name: "blank lines and comments on top of the limit",
      code: "// One\na();\n\n/*\n  Two\n\n*/\nb();\nc();\n",
      ...atMost(3),
    },
    {
      name: "a component at the limit",
      code: first,
      filename: twoScripts,
      ...atMost(13),
    },
    {
      name: "a component's second script, counted with its first",
      code: second,
      filename: twoScripts,
      ...atMost(1),
    },
  ],
  invalid: [
    {
      name: "a file over the limit",
      code: "a();\nb();\nc();\nd();\n",
      ...counted(4, 3),
    },
    {
      name: "code that shares its line with a comment",
      code: "a(); // One\n/* Two */ b();\nc();\nd(/*\n*/);\n",
      ...counted(5, 3),
    },
    {
      name: "a component over the limit",
      code: first,
      filename: twoScripts,
      ...counted(13, 12),
    },
    {
      name: "a component with an empty script",
      code: "",
      filename: component(
        "Empty",
        "<script setup></script>\n<template>\n  <p />\n</template>\n"
      ),
      ...counted(4, 3),
    },
    {
      name: "a component with code on both sides of a long comment",
      code: "a();",
      filename: component(
        "Between",
        "<script>\na();\n</script>\n<template>\n  <p /><!-- One\n  Two\n  --><p />\n</template>\n"
      ),
      ...counted(7, 6),
    },
    {
      name: "a component whose other script only Vue can parse",
      code: "a();",
      filename: component(
        "Tsx",
        '<script lang="tsx">\na();\n</script>\n<script setup lang="tsx">\nconst b = <p />;\n</script>\n'
      ),
      ...counted(6, 5),
    },
    {
      name: "a component with the same code in both scripts",
      code: "a();",
      filename: component(
        "Same",
        "<script>\na();\n</script>\n<script setup>\na();\n</script>\n"
      ),
      ...counted(6, 5),
    },
    {
      name: "a component that isn't saved yet",
      code: "a();\nb();\n",
      filename: join(folder, "Unsaved.vue"),
      ...counted(2, 1),
    },
    {
      name: "a component with unsaved changes",
      code: "a();\nb();\n",
      filename: twoScripts,
      ...counted(2, 1),
    },
  ],
});

tester.run("script-length", plugin.rules["script-length"], {
  valid: [
    {
      name: "short scripts in a longer component",
      code: first,
      filename: twoScripts,
      ...atMost(4),
    },
  ],
  invalid: [
    {
      name: "scripts that are long together",
      code: first,
      filename: twoScripts,
      ...counted(4, 3),
    },
  ],
});

tester.run("no-ternary-condition", plugin.rules["no-ternary-condition"], {
  valid: ["a ? b : c;", "a ? f(b ? c : d) : e;", "f(a ? b : c) ? d : e;"],
  invalid: [
    { code: "(a ? b : c) ? d : e;", errors: 1 },
    { code: "((a ? b : c) as boolean) ? d : e;", errors: 1 },
  ],
});

tester.run("no-asserted-function", plugin.rules["no-asserted-function"], {
  valid: [
    "const a = f(() => 1) as A;",
    "const a = { b: () => 1 } satisfies A;",
    "f((() => 1) as A);",
    "let a;",
  ],
  invalid: [
    { code: "const a = (() => 1) as A;", errors: 1 },
    { code: "const a = (() => 1) satisfies A;", errors: 1 },
    { code: "const a = <A>(() => 1);", errors: 1 },
    { code: "const a = function () {} as unknown as A;", errors: 1 },
  ],
});
