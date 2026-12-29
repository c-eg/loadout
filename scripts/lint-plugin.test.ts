import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";
import plugin from "./lint-plugin";

RuleTester.describe = describe;
RuleTester.it = it;

const options = [{ max: 3 }];

new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } }).run(
  "file-length",
  plugin.rules["file-length"],
  {
    valid: [
      { name: "a file at the limit", code: "a();\nb();\nc();\n", options },
      {
        name: "blank lines and comments on top of the limit",
        code: "// One\na();\n\n/*\n  Two\n\n*/\nb();\nc();\n",
        options,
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
              "4 lines of code, and the aim is at most 3. Move a part with a purpose of its own into a named file.",
          },
        ],
      },
      {
        name: "code that shares its line with a comment",
        code: "a(); // One\n/* Two */ b();\nc();\nd(/*\n*/);\n",
        options,
        errors: 1,
      },
    ],
  }
);
