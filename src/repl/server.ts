import { format, inspect } from "node:util";
import { Runtime } from "../runtime.ts";

type Request = {
  id: string;
  code: string;
  ns: string;
}

process.stderr.write = process.stdout.write.bind(process.stdout);
console.error = console.log;

const runtime = new Runtime({});

async function evaluate(request: Request) {
  try {
    const value = await runtime.eval(request.code, request.ns);
    const result = inspect(value, { depth: 2 });
    console.log(JSON.stringify({ id: request.id, status: "done", result }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(JSON.stringify({ id: request.id, status: "error", message }));
  }
}

process.on("unhandledRejection", (reason) => {
  console.log(`unhandledRejection: ${format(reason)}\n`);
});
process.on("uncaughtException", (error) => {
  console.log(`uncaughtException: ${format(error)}\n`);
});

let buffer = "";
process.stdin.setEncoding("utf8")
for await (const chunk of process.stdin) {
  const lines = (buffer + chunk).split("\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    evaluate(JSON.parse(line));
  }
}
