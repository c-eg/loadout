import { parse, type SFCTemplateBlock } from "vue/compiler-sfc";

type TemplateNode = NonNullable<SFCTemplateBlock["ast"]>["children"][number];
type TemplateElement = Extract<TemplateNode, { props: unknown }>;
type Binding = NonNullable<
  Extract<TemplateElement["props"][number], { exp?: unknown }>["exp"]
>;
type Expression = Exclude<Binding["ast"], false | null | undefined>;

function splitClassTokens(value = ""): string[] {
  return value.split(/\s+/).filter((token) => token.length > 0);
}

function classesInObject(
  properties: Extract<Expression, { type: "ObjectExpression" }>["properties"]
): string[] {
  return properties.flatMap((property) => {
    if (property.type !== "ObjectProperty" || property.computed) {
      return [];
    }

    const { key } = property;

    if (key.type === "Identifier") {
      return [key.name];
    }

    return key.type === "StringLiteral" ? splitClassTokens(key.value) : [];
  });
}

function classesInExpression(expression: Binding["ast"]): string[] {
  if (!expression) {
    return [];
  }

  if (expression.type === "StringLiteral") {
    return splitClassTokens(expression.value);
  }

  if (expression.type === "ArrayExpression") {
    return expression.elements.flatMap(classesInExpression);
  }

  if (expression.type === "ObjectExpression") {
    return classesInObject(expression.properties);
  }

  if (expression.type === "ConditionalExpression") {
    return [expression.consequent, expression.alternate].flatMap(
      classesInExpression
    );
  }

  if (expression.type === "LogicalExpression") {
    const { operator, left, right } = expression;

    // The left of && is only a condition.
    return (operator === "&&" ? [right] : [left, right]).flatMap(
      classesInExpression
    );
  }

  return [];
}

function classesOn({ props }: TemplateElement): string[] {
  return props.flatMap((prop) => {
    if ("value" in prop) {
      return prop.name === "class" ? splitClassTokens(prop.value?.content) : [];
    }

    const bindsClass =
      "exp" in prop &&
      prop.name === "bind" &&
      prop.arg &&
      "content" in prop.arg &&
      prop.arg.content === "class";

    return bindsClass ? classesInExpression(prop.exp?.ast) : [];
  });
}

function classesInNodes(nodes: TemplateNode[]): string[] {
  return nodes.flatMap((node) =>
    "props" in node
      ? [...classesOn(node), ...classesInNodes(node.children)]
      : []
  );
}

/** Every class a template can give an element, including in simple bindings. */
export function extractVueTemplateClasses(vueSource: string): string[] {
  const { template } = parse(vueSource).descriptor;

  return classesInNodes(template?.ast?.children ?? []);
}
