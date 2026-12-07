#!/usr/bin/env -S node --experimental-import-meta-resolve

if (process.argv.includes("--server")) {
  await import("./src/repl/server.ts");
} else {
  await import("./src/repl/client.ts");
}
