import type { RuleTester } from "oxlint/plugins-dev";
import {
  componentLines,
  countScriptLines,
  type CodeLines,
} from "./code-lines.ts";

type Rule = Parameters<RuleTester["run"]>[1];
type Context = Parameters<NonNullable<Rule["create"]>>[0];
type Statement = Context["sourceCode"]["ast"]["body"][number];
type Expression = Extract<
  Statement,
  { type: "ExpressionStatement" }
>["expression"];

function codeLines({ filename, sourceCode }: Context): CodeLines {
  const { text } = sourceCode;
  const lines = countScriptLines(text, sourceCode.getAllComments());
  const component = filename.endsWith(".vue")
    ? componentLines(filename, text, lines)
    : undefined;

  return component ?? { file: lines, script: lines };
}

function lengthRule(part: keyof CodeLines): Rule {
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
          const count = codeLines(context)[part];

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

function withoutAssertions(expression: Expression): Expression {
  if (
    expression.type === "TSAsExpression" ||
    expression.type === "TSSatisfiesExpression" ||
    expression.type === "TSTypeAssertion" ||
    expression.type === "TSNonNullExpression"
  ) {
    return withoutAssertions(expression.expression);
  }

  return expression;
}

// Oxlint's no-nested-ternary only looks at a ternary's two answers.
const noTernaryCondition: Rule = {
  create(context) {
    return {
      ConditionalExpression({ test }) {
        if (withoutAssertions(test).type === "ConditionalExpression") {
          context.report({
            node: test,
            message: "Give the inner ternary a name before testing it.",
          });
        }
      },
    };
  },
};

// Oxlint's func-style misses a function with a type assertion around it.
const noAssertedFunction: Rule = {
  create(context) {
    return {
      VariableDeclarator({ init }) {
        const value = init && withoutAssertions(init);

        if (
          value !== init &&
          (value?.type === "ArrowFunctionExpression" ||
            value?.type === "FunctionExpression")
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
    "file-length": lengthRule("file"),
    "max-file-length": lengthRule("file"),
    "script-length": lengthRule("script"),
    "no-ternary-condition": noTernaryCondition,
    "no-asserted-function": noAssertedFunction,
  },
};

export default plugin;
