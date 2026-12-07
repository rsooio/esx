import { start } from "node:repl";
import { Runtime } from "../runtime.ts";
import { format, inspect } from "node:util";

const SERVER = true;

let ns = "esx:user";

const runtime = new Runtime({});

console.log("Welcome to the REPL with namespaces!");
console.log("Type .help for more information.");

const repl = start({
  prompt: "",
  preview: false,
  completer: (line, callback) => callback(null, [[], line]),
  ...(SERVER && {
    writer: (output) => {
      const value = inspect(output);
      return JSON.stringify({ type: "result", value, ns });
    },
  }),
  eval: (code, _context, _file, callback) => {
    if (SERVER) code = JSON.parse(code);
    if (code === "\n") return repl.displayPrompt();
    runtime.eval(code, ns)
      .then((result) => callback(null, result))
      .catch((error) => callback(error, undefined));
  },
  handleError(error) {
    let message = error instanceof Error ? error.message : String(error);
    if (SERVER) message = JSON.stringify({ type: "error", message, ns });
    console.log(message);
    repl.displayPrompt();
    return "ignore";
  },
});

function switchNamespace(specifier: string) {
  if (!specifier) {
    console.log(`Current namespace: ${ns}`);
  } else {
    ns = runtime.resolve(specifier, ns);
    console.log(`Switched to namespace: ${ns}`);
    repl.setPrompt(`${ns}> `);
  }
  repl.displayPrompt();
}

repl.defineCommand("ns", {
  help: "Switch namespace",
  action(specifier: string) {
    try {
      switchNamespace(specifier.trim())
    } catch (error) {
      console.log(error instanceof Error ? error.message : String(error));
      repl.displayPrompt();
    }
  },
});

repl.defineCommand("load", {
  help: "Load a module into the current namespace",
  async action(specifier: string) {
    specifier = specifier.trim() || ns;
    try {
      await runtime.load(ns, specifier);
      console.log(`Loaded module: ${specifier}`);
    } catch (err) {
      console.log(err instanceof Error ? err.message : String(err));
    }
    this.displayPrompt();
  },
});

repl.defineCommand("vars", {
  help: "List variables in the current namespace",
  async action() {
    try {
      const vars = Object.keys(runtime.vals(ns));
      if (vars.length === 0) {
        console.log("No variables in the current namespace");
      } else {
        console.log("Variables in the current namespace:");
        for (const v of vars) {
          console.log(`- ${v}`);
        }
      }
    } catch (error) {
      console.log(error instanceof Error ? error.message : String(error));
    }
    this.displayPrompt();
  },
});

switchNamespace(ns);
