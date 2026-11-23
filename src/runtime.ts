import { basename, dirname, extname, join } from "node:path";
import Arborist from "@npmcli/arborist";
import { readdir, readFile } from "node:fs/promises";
import { transpile } from "./transpile.ts";
import { PackageManager } from "./module.ts";

export type RuntimeOptions = {
  // global scope for the runtime, defaults to globalThis
  global?: Record<string, any>;

  // import a module, return the module's scope and exports
  import?(specifier: string, parent?: string): Promise<object | undefined>;

  // load a module, return the module's code as string
  load?(url: string): Promise<string>;

  // support for importing npm packages, for example: "npm:lodash@4.17.21"
  npm?: string | Arborist.Options
}

export class Runtime {
  private readonly options: RuntimeOptions;
  private readonly evaluate: (...args: any[]) => any;
  private readonly args: Record<string, any> = {};
  private readonly modules = new Map<string, object>();
  private readonly pm: PackageManager | null = null;

  constructor(options: RuntimeOptions = {}) {
    if (options.npm) {
      if (typeof options.npm === "string") options.npm = { path: options.npm };
      this.pm = new PackageManager(options.npm);
    }
    options.global = Object.create(options.global ?? globalThis);
    this.options = options;
    this.args = {
      __import: this.import.bind(this),
    }
    this.evaluate = Function(
      ...Object.keys(this.args),
      "scope",
      "code",
      "return eval(code)",
    ) as (...args: any[]) => any;
  }

  async eval(source: string, module: string) {
    const scope = this.modules.getOrInsert(module, this.global);
    const code = transpile(source, module);
    return this.evaluate(...Object.values(this.args), scope, code)
      .then((result: { value?: unknown }) => result?.value);
  }

  vals(specifier: string) {
    return this.modules.get(specifier) ?? {};
  }

  list() {
    return [...this.modules.keys()];
  }

  resolve(specifier: string, parent?: string) {
    if (specifier.startsWith("esx:")) return specifier;
    if (parent?.startsWith("esx:")) parent = undefined;
    if (specifier.startsWith("npm:")) {
      if (!this.pm) throw new Error("NPM support is not enabled");
      return this.pm.resolve(specifier.slice(4));
    }
    try {
      return import.meta.resolve(specifier, parent);
    } catch {
      throw new Error(`Cannot resolve module specifier: ${specifier}`);
    }
  }

  /*
   * TODO: support for loading modules with different extensions
   * {<none>}  => {js,ts,jsx,tsx,mjs,cjs}
   * {js}      => {js,ts,jsx,tsx,mjs,cjs}
   * {jsx}     => {jsx,tsx}
   * {ts}      => {ts,tsx}
   * {<other>} => {<other>}
   */
  async load(url: string) {
    if (this.options.load) return this.options.load(url);
    const { pathname } = new URL(url);
    const files = await readdir(dirname(pathname));
    if (files.includes(basename(pathname))) return readFile(pathname, "utf8");
    const base = basename(pathname, extname(pathname));
    const targets = files.filter((file) => file.startsWith(base + "."));
    if (targets.length === 0) throw new Error(`Module not found: ${url}`);
    if (targets.length > 1) throw new Error(`Multiple modules found: ${url}`);
    return readFile(join(dirname(pathname), targets[0]), "utf8");
  }

  private get global() {
    return Object.create(this.options.global ?? globalThis);
  }

  private async import(specifier: string, parent: string) {
    const url = this.resolve(specifier, parent);
    if (this.modules.has(url)) return this.modules.get(url)!;
    const module = await this.options.import?.(specifier, parent);
    if (module) return (this.modules.set(url, module), module);
    if (this.pm && specifier.startsWith("npm:")) {
      await this.pm.install(specifier.slice(4).split("/", 1)[0]);
    }
    if (url.startsWith("file://") && !url.includes("node_modules")) {
      await this.eval(await this.load(url), url);
    } else {
      this.modules.set(url, Object.assign(this.global, await import(url)));
    }
    return this.modules.get(url)!;
  }
}
