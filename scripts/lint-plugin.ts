import type { RuleTester } from "oxlint/plugins-dev";

type Rule = Parameters<RuleTester["run"]>[1];

// Oxlint's own max-lines has a single level, which fails the lint. This one can
// warn well before that.
const fileLength: Rule = {
  meta: {
    schema: [
      {
        type: "object",
        properties: { max: { type: "integer" } },
        required: ["max"],
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    return {
      Program(node) {
        const { max } = context.options[0] as { max: number };
        const { text } = context.sourceCode;
        let code = "";
        let end = 0;

        for (const { range } of context.sourceCode.getAllComments()) {
          code += text.slice(end, range[0]);
          // Keep the code around a comment on lines of its own.
          code += text.slice(...range).replace(/[^\n]/g, "");
          end = range[1];
        }

        code += text.slice(end);
        const count = code.split("\n").filter((line) => line.trim()).length;

        if (count > max) {
          context.report({
            node,
            message: `${count} lines of code, and the aim is at most ${max}. Move a part with a purpose of its own into a named file.`,
          });
        }
      },
    };
  },
};

const plugin: { meta: { name: string }; rules: { "file-length": Rule } } = {
  meta: { name: "loadout" },
  rules: { "file-length": fileLength },
};

export default plugin;
