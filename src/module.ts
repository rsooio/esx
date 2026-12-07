import Arborist, { type Options } from "@npmcli/arborist";
import { sep } from "node:path";
import { mkdirSync } from "node:fs";

try {
  import.meta.resolve(".", "");
  console.error("Error: --experimental-import-meta-resolve is not enabled");
  process.exit(1);
} catch {
  // parent is not a valid URL, expected throw when flag is enabled
}

export class PackageManager {
  private readonly arborist: Arborist;

  constructor(options?: Options) {
    if (options?.path) mkdirSync(options.path, { recursive: true });
    this.arborist = new Arborist(options);
  }

  resolve(specifier: string) {
    specifier = specifier.replace("@", "__v");
    const parent = new URL(this.arborist.path + sep, "file://");
    return import.meta.resolve(specifier, parent);
  }

  async install(pkg: string) {
    const tree = await this.arborist.loadActual();
    if (tree.children.has(pkg.replace("@", "__v"))) return;
    if (!await this.exists(pkg)) {
      throw new Error(`Package ${pkg} does not exist in the registry`);
    }
    console.log(`Installing ${pkg}...`);
    await this.arborist.reify({
      add: [`${pkg.replace("@", "__v")}@npm:${pkg}`],
    });
  }

  private async exists(pkg: string) {
    const [name, version] = pkg.split("@");
    const resp = await fetch(
      this.arborist.options.registry + encodeURIComponent(name),
    );
    if (!resp.ok) return;
    const meta = await resp.json();
    return meta.versions?.[version] !== undefined;
  }
}
