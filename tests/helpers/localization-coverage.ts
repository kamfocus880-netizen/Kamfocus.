import ts from "typescript";

const copyProps = new Set(["title", "label", "placeholder", "subtitle", "eyebrow", "accessibilityLabel", "accessibilityHint"]);
const textTags = new Set(["Text", "LocalizedText", "InlineNotice", "SmallLabel", "Pill"]);

export function visibleUiPhrases(source: string, path: string): string[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = new Set<string>();
  const remember = (text: string) => {
    if (/\p{L}/u.test(text)) found.add(text);
  };

  function variants(node?: ts.Node): string[] {
    if (!node) return [];
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
    if (ts.isJsxText(node)) return [normalizeJsxText(node.text)];
    if (ts.isJsxExpression(node)) return variants(node.expression);
    if (ts.isParenthesizedExpression(node)) return variants(node.expression);
    if (ts.isConditionalExpression(node)) return [...variants(node.whenTrue), ...variants(node.whenFalse)];
    if (ts.isTemplateExpression(node)) {
      let value = node.head.text;
      node.templateSpans.forEach((span, index) => { value += `{${index}}${span.literal.text}`; });
      return [value];
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "t") return variants(node.arguments[0]);
    return [];
  }

  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && copyProps.has(node.name.getText(file))) variants(node.initializer).forEach(remember);
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && copyProps.has(node.name.text)) variants(node.initializer).forEach(remember);
    if (ts.isJsxElement(node) && textTags.has(node.openingElement.tagName.getText(file))) {
      const preserve = node.openingElement.attributes.properties.some((attribute) => ts.isJsxAttribute(attribute)
        && attribute.name.getText(file) === "translate" && attribute.initializer?.getText(file) === "{false}");
      if (!preserve) {
        const children = node.children.filter((child) => !ts.isJsxText(child) || normalizeJsxText(child.text).length > 0);
        if (children.length === 1) variants(children[0]).forEach(remember);
        else {
          let options = [""];
          let slot = 0;
          for (const child of children) {
            const values = variants(child);
            const choices = values.length ? values : [`{${slot++}}`];
            options = options.flatMap((prefix) => choices.map((suffix) => prefix + suffix)).slice(0, 32);
          }
          options.forEach(remember);
        }
      }
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(file);
      if (/^(set(?:Local)?Notice|t)$/.test(callee)) variants(node.arguments[0]).forEach(remember);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return [...found].sort();
}

// React's JSX whitespace normalization; spaces within a single line are meaningful.
function normalizeJsxText(text: string): string {
  const lines = text.split(/\r\n|\n|\r/);
  const output: string[] = [];
  lines.forEach((line, index) => {
    let value = line.replace(/\t/g, " ");
    if (index !== 0) value = value.replace(/^ +/, "");
    if (index !== lines.length - 1) value = value.replace(/ +$/, "");
    if (value) output.push(value);
  });
  return output.join(" ");
}
