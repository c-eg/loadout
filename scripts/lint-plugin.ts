import { readFileSync } from "node:fs";
import type { RuleTester } from "oxlint/plugins-dev";

type Rule = Parameters<RuleTester["run"]>[1];
type Context = Parameters<NonNullable<Rule["create"]>>[0];

function blankOut(comment: string) {
  // Keep the code around a comment on lines of its own.
  return comment.replace(/[^\n]/g, "");
}

function scriptCode({ sourceCode }: Context) {
  const { text } = sourceCode;
  let code = "";
  let end = 0;

  for (const { range } of sourceCode.getAllComments()) {
    code += text.slice(end, range[0]) + blankOut(text.slice(...range));
    end = range[1];
  }

  return code + text.slice(end);
}

function fileCode(context: Context) {
  const code = scriptCode(context);

  if (!context.filename.endsWith(".vue")) {
    return code;
  }

  // Oxlint only passes on what is inside a component's script.
  return readFileSync(context.filename, "utf8")
    .replace(context.sourceCode.text, () => code)
    .replace(/<!--.*?-->/gs, blankOut);
}

function lengthRule(codeOf: (context: Context) => string): Rule {
  return {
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
          const lines = codeOf(context).split("\n");
          const count = lines.filter((line) => line.trim()).length;

          if (count > max) {
            context.report({
              node,
              message: `${count} lines of code is more than ${max}. Move a part with a purpose of its own into a named file.`,
            });
          }
        },
      };
    },
  };
}

// Oxlint's no-nested-ternary only looks at a ternary's two answers.
const noTernaryCondition: Rule = {
  create(context) {
    return {
      "ConditionalExpression > ConditionalExpression.test"(node) {
        context.report({
          node,
          message: "Give the inner ternary a name before testing it.",
        });
      },
    };
  },
};

// Oxlint's func-style misses a function followed by `as` or `satisfies`.
const noAssertedFunction: Rule = {
  create(context) {
    return {
      VariableDeclarator({ init }) {
        let value = init;

        while (
          value?.type === "TSAsExpression" ||
          value?.type === "TSSatisfiesExpression"
        ) {
          value = value.expression;
        }

        if (
          value &&
          value !== init &&
          (value.type === "ArrowFunctionExpression" ||
            value.type === "FunctionExpression")
        ) {
          context.report({
            node: value,
            message: "Declare a named function with `function`.",
          });
        }
      },
    };
  },
};

type RuleName =
  | "file-length"
  | "max-file-length"
  | "script-length"
  | "no-ternary-condition"
  | "no-asserted-function";

const plugin: { meta: { name: string }; rules: Record<RuleName, Rule> } = {
  meta: { name: "loadout" },
  rules: {
    // Two names for one rule, so that a long file can warn before it fails.
    "file-length": lengthRule(fileCode),
    "max-file-length": lengthRule(fileCode),
    "script-length": lengthRule(scriptCode),
    "no-ternary-condition": noTernaryCondition,
    "no-asserted-function": noAssertedFunction,
  },
};

export default plugin;
