import { Parser } from "acorn";
import type { AnyNode, Expression, Identifier, Literal } from "acorn";
import { base } from "acorn-walk";
import MagicString from "magic-string";
import { stripTypeScriptTypes } from "node:module";

export const parser = Parser.extend((BaseParser) => class extends BaseParser {
  raiseRecoverable(pos: number, message: string) {
    if (/^Export '.*' is not defined$/.test(message)) return;
    // @ts-expect-error override
    return super.raiseRecoverable(pos, message);
  }
});

function nameof(specifier: { name?: string; value?: Literal["value"] }) {
  return specifier.name ?? JSON.stringify(specifier.value);
}

function mapReturn(map: (node: Expression, parent?: AnyNode) => void) {
  return function walk(nodes: AnyNode[]) {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      switch (node.type) {
        case "EmptyStatement":
          continue;
        case "ExpressionStatement":
          map(node.expression, node);
          break;
        case "ReturnStatement":
          if (node.argument) map(node.argument);
          break;
        case "BlockStatement":
          walk(node.body);
          break;
        case "TryStatement":
          walk(node.block.body);
          if (node.handler) walk(node.handler.body.body);
          if (node.finalizer) walk(node.finalizer.body);
          break;
        case "IfStatement":
          walk([node.consequent]);
          if (node.alternate) walk([node.alternate]);
          break;
      }
      break;
    }
  };
}

function isVariableReference(_node: Identifier, ancestors: AnyNode[]) {
  const [parent] = ancestors;
  switch (parent?.type) {
    case "ObjectPattern":
      return false;
    default:
      return true;
  }
}

const BLOCK = "const _ = scope;{const scope = Object.create(_);";
const ROOT = BLOCK + "scope[Symbol.for('root')] = scope;"

export function transpile(source: string, file?: string) {
  source = stripTypeScriptTypes(source);

  const ast = parser.parse(source, {
    sourceType: "module",
    ecmaVersion: "latest",
    allowAwaitOutsideFunction: true,
    allowReturnOutsideFunction: true,
  });

  const s = new MagicString(source);

  (function walk(node: AnyNode, ancestors: AnyNode[] = []) {
    switch (node.type) {
      case "FunctionDeclaration":
        // s.prependLeft(node.start, `scope.${node.id?.name ?? "default"} = `);
        if (node.id) s.prependLeft(node.start, `scope.${node.id.name} = `);
      case "FunctionExpression":
        node.start = source.indexOf("(", node.start);
      case "ArrowFunctionExpression":
        const index = source.lastIndexOf(")", node.body.start) + 1;
        const gap = source.slice(index, node.body.start);
        s.appendLeft(node.start, `(...args)${gap}{${ROOT}`);
        s.appendLeft(node.end, "}}");
        s.update(index, node.body.start, ";");
        if (node.params.length) {
          node.params.forEach((param) => walk(param, [node, ...ancestors]));
          s.prependLeft(node.params[0].start, "[");
          s.appendLeft(index - 1, "] = args");
        } else {
          s.remove(node.start, node.body.start);
        }
        node = node.body;
        if (node.type !== "BlockStatement") {
          s.appendLeft(node.start, "return ");
        }
        break;
      case "ClassDeclaration":
        // s.prependLeft(node.start, `scope.${node.id?.name ?? "default"} = `);
        if (node.id) s.prependLeft(node.start, `scope.${node.id.name} = `);
      case "ClassExpression":
        if (node.superClass) walk(node.superClass, [node, ...ancestors]);
        node = node.body;
        break;
      case "BlockStatement":
        s.appendLeft(node.start + 1, BLOCK);
        s.appendRight(node.end - 1, "}");
        break;
      case "CatchClause":
        if (node.param) {
          s.appendLeft(node.start + 5, " (err) {");
          const right = source.indexOf(")", node.param.end);
          s.appendLeft(right, ` = err`);
          s.appendRight(right + 1, ";");
          node.body.start = source.indexOf("(", node.start) - 1;
          walk(node.param, [node, ...ancestors]);
        }
        node = node.body;
        s.appendLeft(node.start + 1, BLOCK);
        s.appendRight(node.end - 1, "}}");
        break;
      case "VariableDeclaration":
        if (node.declarations.length) {
          s.update(node.start, node.declarations[0].start, "(");
          s.appendRight(node.declarations.at(-1)!.end, ")");
        } else {
          s.remove(node.start, node.end);
        }
        break;
      case "Identifier":
        if (isVariableReference(node, ancestors)) {
          s.update(node.start, node.end, `scope.${node.name}`);
        }
        break;
      case "ObjectPattern":
        // TODO: handle hoisted variables
        for (const prop of node.properties) {
          if (prop.type === "RestElement") {
            s.appendLeft(prop.argument.start, "scope.");
          } else if (prop.value.type === "Identifier") {
            const prefix = prop.shorthand ? `${prop.value.name}: ` : "";
            s.appendLeft(prop.value.start, `${prefix}scope.`);
          }
        }
        break;
      case "ImportDeclaration": // TODO: handle attributes
        s.remove(node.start, node.end);
        s.appendLeft(
          node.start,
          `{const _ = await __import("${node.source.value}", "${file}");`,
        );
        s.appendRight(node.start, "}");
        for (const specifier of node.specifiers) {
          const name = (() => {
            if (specifier.type === "ImportDefaultSpecifier") return "_.default";
            if (specifier.type === "ImportNamespaceSpecifier") return "_";
            return `_.${nameof(specifier.imported)}`;
          })();
          s.appendLeft(node.start, `scope.${specifier.local.name} = ${name};`);
        }
        break;
      case "ImportExpression": // TODO: handle options
        s.update(node.start, node.end, `await __import("${node.source}")`);
        break;
      case "ExportDefaultDeclaration":
        s.overwrite(node.start, node.declaration.start, "scope.default = ");
        break;
      case "ExportNamedDeclaration": // TODO: support export { foo, bar }
        s.remove(node.start, node.declaration?.start ?? node.end);
        break;
      case "ExportAllDeclaration": // TODO: support export * as
        s.remove(node.start, node.end);
        break;
    }
    // @ts-expect-error base is a recursive walker
    base[node.type](node, null, (n) => walk(n, [node, ...ancestors]));
  })(ast);

  // TODO: all return statements outside of functions should be wrapped
  const mapper = mapReturn((node, parent) => {
    if (parent) s.appendLeft(parent.start, "return ");
    s.appendLeft(node.start, "{ value: (");
    s.appendLeft(node.end, ") }");
  });

  mapper(ast.body);
  s.prepend("(async () => {").append("})();");

  if (file) s.append(`\n//# sourceURL=${file}`);
  const sourceMap = s.generateMap({ hires: true, includeContent: true });
  s.append(`\n//# sourceMappingURL=${sourceMap.toUrl()}`);

  return s.toString();
}
