import type { AnyNode, Identifier } from "acorn";
import { parser } from "./transform.ts";
import { base } from "acorn-walk";
import MagicString from "magic-string";

function isPatternBinding(ancestors: AnyNode[]) {
  for (const ancestor of ancestors) {
    switch (ancestor.type) {
      case "ObjectPattern":
      case "ArrayPattern":
      case "Property":
      case "RestElement":
      case "AssignmentPattern":
        continue;
      case "VariableDeclarator":
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression":
      case "CatchClause":
        return true;
      default:
        return false;
    }
  }
  return false;
}

export function isVariableReference(node: Identifier, ancestors: AnyNode[]) {
  const [parent] = ancestors;
  switch (parent?.type) {
    case "ObjectPattern":
      return false;
    default:
      return true;
  }
}

const BLOCK = "const _scope = scope;const scope = Object.create(_scope);";
const ROOT = BLOCK + "scope[Symbol.for('root')] = scope;"

export function transpile(source: string, file?: string) {
  const ast = parser.parse(source, {
    sourceType: "module",
    ecmaVersion: "latest",
    allowAwaitOutsideFunction: true,
  });

  const s = new MagicString(source);

  function debug(node: AnyNode) {
    const code = source.slice(node.start, node.end);
    console.log("```" + node.type + "\n" + code + "\n```");
  }

  s.appendLeft(0, ROOT);

  (function walk(node: AnyNode, ancestors: AnyNode[] = []) {
    // debug(node);
    switch (node.type) {
      case "FunctionDeclaration":
        s.prependLeft(node.start, `scope.${node.id?.name ?? "default"} = `);
        node.start = node.id?.end ?? node.start + 7;
      case "FunctionExpression":
      case "ArrowFunctionExpression":
        const index = source.lastIndexOf(")", node.body.start) + 1;
        const gap = source.slice(index, node.body.start);
        s.prependLeft(node.start, `(...args)${gap}{${ROOT}`);
        s.overwrite(index, node.body.start, ";");
        if (node.params.length) {
          node.params.forEach((param) => walk(param, [node, ...ancestors]));
          s.prependLeft(node.params[0].start, "[");
          s.appendLeft(index - 1, "] = args");
        } else {
          s.remove(node.start, node.body.start);
        }
        s.prependLeft(node.end, "}");
        node = node.body;
        if (node.type !== "BlockStatement") {
          s.prependLeft(node.start, "return ");
        }
        return;
      case "ClassDeclaration":
        s.prependLeft(node.start, `scope.${node.id?.name ?? "default"} = `);
      case "ClassExpression":
        if (node.superClass) walk(node.superClass, [node, ...ancestors]);
        node = node.body;
        break;
      case "BlockStatement":
        s.appendLeft(node.start + 1, BLOCK);
        break;
      case "CatchClause":
        node = node.body;
        break;
      case "VariableDeclaration":
        if (node.declarations.length) {
          s.overwrite(node.start, node.declarations[0].start, "(");
          s.appendRight(node.declarations.at(-1)!.end, ")");
        } else {
          s.remove(node.start, node.end);
        }
        break;
      case "Identifier":
        if (isVariableReference(node, ancestors)) {
          s.overwrite(node.start, node.end, `scope.${node.name}`);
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
        s.overwrite(node.start, node.end, `await __import(${JSON.stringify(node)})`);
        break;
      case "ImportExpression": // TODO: handle options
        s.overwrite(node.start, node.end, `await __import(${JSON.stringify(node)})`);
        break;
    }
    // @ts-expect-error base is a recursive walker
    base[node.type](node, null, (n) => walk(n, [node, ...ancestors]));
  })(ast);

  for (let i = ast.body.length - 1; i >= 0; i--) {
    const node = ast.body[i];
    if (node.type === "EmptyStatement") continue;
    if (node.type === "ExpressionStatement") {
      s.prependLeft(node.expression.start, "{ value: (");
      s.prependLeft(node.start, "return ");
      s.appendLeft(node.expression.end, ") }");
    }
    break;
  }

  s.prepend("(async () => {").append("})();");

  if (file) s.append(`\n//# sourceURL=${file}`);
  s.append(`\n//# sourceMappingURL=${s.generateMap({ hires: true }).toUrl()}`);

  return s.toString();
}

// export function transpile(source: string) {
//   const ast = parser.parse(source, {
//     sourceType: "module",
//     ecmaVersion: "latest",
//     allowAwaitOutsideFunction: true,
//   });

//   const edits: { index: number; length: number; text: string }[] = [];

//   function replace(index: number, length: number, text = "") {
//     edits.push({ index, length, text });
//   }

//   function scoped(node: AnyNode, root = false) {
//     replace(node.start, 0, "((scope) => ");
//     replace(node.end, 0, `)(scoped(scope, ${root}))`);
//   }

//   function debug(node: AnyNode) {
//     const code = source.slice(node.start, node.end);
//     console.log("```" + node.type + "\n" + code + "\n```");
//   }

//   (function walk(node: AnyNode, ancestors: AnyNode[] = []) {
//     // debug(node);
//     switch (node.type) {
//       case "FunctionDeclaration":
//         replace(node.start, 0, `scope.${node.id?.name ?? "default"} = `);
//         node.start = node.id?.end ?? node.start + 7;
//       case "FunctionExpression":
//       case "ArrowFunctionExpression":
//         const index = source.lastIndexOf(")", node.body.start) + 1;
//         const gap = source.slice(index, node.body.start);
//         replace(node.start, 0, `(...args)${gap}{const scope = scopped(scope);`);
//         replace(index, node.body.start - index, ";");
//         if (node.params.length) {
//           node.params.forEach((param) => walk(param, [node, ...ancestors]));
//           replace(node.params[0].start, 0, "[");
//           replace(index - 1, 0, "] = args");
//         }
//         replace(node.end, 0, "}");
//         node = node.body;
//         if (node.type !== "BlockStatement") {
//           replace(node.start, 0, "return ");
//         }
//         return;
//       case "ClassDeclaration":
//         replace(node.start, 0, `scope.${node.id?.name ?? "default"} = `);
//       case "ClassExpression":
//         if (node.superClass) walk(node.superClass, [node, ...ancestors]);
//         node = node.body;
//         break;
//       case "BlockStatement":
//         replace(node.start + 1, 0, "const scope = Object.create(scope);");
//         break;
//       case "CatchClause":
//         node = node.body;
//         break;
//       case "VariableDeclaration":
//         if (node.declarations.length) {
//           replace(node.start, node.declarations[0].start - node.start, "(");
//           replace(node.declarations.at(-1)!.end, 0, ")");
//         } else {
//           replace(node.start, node.end);
//         }
//         break;
//       case "Identifier":
//         // replace(node.start, 0, "scope.");
//         if (isVariableReference(node, ancestors)) {
//           replace(node.start, node.end - node.start, `(scope.${node.name}`);
//           replace(node.end, 0, ")");
//         }
//         break;
//       case "ObjectPattern":
//         for (const prop of node.properties) {
//           if (prop.type === "RestElement") {
//             replace(prop.argument.start, 0, "scope.");
//           } else if (prop.value.type === "Identifier") {
//             const prefix = prop.shorthand ? `${prop.value.name}: ` : "";
//             replace(prop.value.start, 0, `${prefix}scope.`);
//           }
//         }
//         break;
//       case "ImportDeclaration": // TODO: handle attributes
//         // const module_xxx = await __import("${file}", ${slice(node.source)})
//         // Object.defineProperties(scope, {
//         //  "default": { value: module_xxx.default },
//         //  "named": { value: module_xxx.named },
//         // });
//         break;
//       case "ImportExpression": // TODO: handle options
//         // await __import("${file}", ${slice(node.source)})
//         return;
//     }
//     // @ts-expect-error base is a recursive walker
//     base[node.type](node, null, (n) => walk(n, [node, ...ancestors]));
//   })(ast);

//   edits.sort((a, b) => b.index - a.index);
//   for (const { index, length, text } of edits) {
//     source = source.slice(0, index) + text + source.slice(index + length);
//   }
//   return source;
// }
