import ts from "typescript";

/**
 * Finds French string literals that look like user-visible copy. Used to make sure that every sentence
 * a screen can show (even through a variable, a map or an Error message) exists in the en/ar/bn catalogs.
 */
const FRENCH_HINT = /[àâçéèêëîïôûùüÿœ’]|\b(le|la|les|des|une|un|votre|vos|pour|avec|pas|est|sont|vous|erreur|impossible|réessayez|veuillez|demande|compte|crédits?|paiement|vidéo|photo|connexion)\b/i;

export type Literal = { text: string; line: number };

function isLoggingCall(node: ts.Node, file: ts.SourceFile): boolean {
  let current: ts.Node | undefined = node.parent;
  for (let depth = 0; current && depth < 4; depth += 1, current = current.parent) {
    if (ts.isCallExpression(current)) {
      const callee = current.expression.getText(file);
      if (/^console\.|^(logger|log)\./.test(callee)) return true;
    }
  }
  return false;
}

export function frenchLiterals(source: string, path: string): Literal[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: Literal[] = [];
  const consider = (node: ts.Node, text: string) => {
    const value = text.replace(/\s+/g, " ").trim();
    if (value.length < 3 || !/\p{L}/u.test(value)) return;
    if (!FRENCH_HINT.test(value)) return;
    if (!value.includes(" ") && !/[àâçéèêëîïôûùüÿœ’]/.test(value)) return;
    if (/^[\w.:/@#%-]+$/.test(value)) return; // identifiers, class names, urls
    if (isLoggingCall(node, file)) return;
    found.push({ text: value, line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) consider(node, node.text);
    else if (ts.isTemplateExpression(node)) {
      let value = node.head.text;
      node.templateSpans.forEach((span, index) => { value += `{${index}}${span.literal.text}`; });
      consider(node, value);
    } else if (ts.isJsxText(node)) consider(node, node.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}
