import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

export interface License {
  name: string;
  /** The project itself has none. */
  version?: string;
  /** The short form, e.g. "MIT OR Apache-2.0". */
  license: string;
  /** What the license files say. */
  text: string;
}

interface Manifest {
  name: string;
  version?: string;
  private?: boolean;
  license: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

/**
 * Packages that are only there in part, without what depends on others: the icons of vscode-icons, and modern-monaco
 * without its language servers.
 */
const WITHOUT_DEPENDENCIES = ["modern-monaco", "vscode-icons"];

const LICENSE_FILE = /^(licen[sc]e|copying|(third.party.)?notice)/i;

/** The directory of the server's package, and that of the whole project. */
const SERVER = join(import.meta.dir, "..");
const PROJECT = join(SERVER, "../..");
const FONTS = join(PROJECT, "packages/fonts");
const LANGUAGE_SERVERS = join(PROJECT, "packages/language-servers");

/**
 * The licenses of all that is in the executable: first the project itself, then Bun, the packages, the fonts and the
 * language servers by name.
 * This is for use as a macro, which runs when the server is built, as the executable has no node_modules.
 */
export function collectLicenses(): License[] {
  const packages: License[] = [];
  const visited = new Set<string>();

  const visit = (directory: string) => {
    if (visited.has(directory)) return;
    visited.add(directory);
    const manifest = readManifest(directory);
    // The project's own packages are private, and are under the license of the project.
    if (!manifest.private) packages.push(readLicense(directory));
    if (WITHOUT_DEPENDENCIES.includes(manifest.name)) return;
    for (const name of getDependencies(manifest)) {
      const dependency = findPackage(name, directory);
      // One that is not there is optional, or else the install would have failed.
      if (dependency) visit(dependency);
    }
  };
  visit(SERVER);

  const project = { ...readLicense(PROJECT), name: "mp-dev" };
  const others = [
    readBunLicense(),
    ...packages,
    ...readLicenseList(join(FONTS, "fonts.json"), FONTS),
    ...readLicenseList(join(LANGUAGE_SERVERS, "servers.json"), join(LANGUAGE_SERVERS, "licenses")),
  ];
  return [project, ...others.sort((a, b) => a.name.localeCompare(b.name))];
}

function readManifest(directory: string): Manifest {
  return JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
}

function readLicense(directory: string): License {
  const { name, version, license } = readManifest(directory);
  return { name, version, license, text: readLicenseText(directory) };
}

function readLicenseText(directory: string) {
  const files = readdirSync(directory).filter((file) => LICENSE_FILE.test(file));
  return files
    .sort()
    .map((file) => readFileSync(join(directory, file), "utf8").trimEnd())
    .join("\n\n\n");
}

/** The fonts and the language servers are not packages. They are in a list, and each has a directory. */
function readLicenseList(list: string, parent: string): License[] {
  const items: Record<string, Omit<License, "text">> = JSON.parse(readFileSync(list, "utf8"));
  return Object.entries(items).map(([directory, { name, version, license }]) => ({
    name,
    version,
    license,
    text: readLicenseText(join(parent, directory)),
  }));
}

/** Bun is in the executable too. Its license, with those of the libraries in it, comes with its types. */
function readBunLicense(): License {
  const bunTypes = findPackage("bun-types", findPackage("@types/bun", SERVER) ?? "");
  if (!bunTypes) throw new Error("bun-types is not installed");
  const text = readFileSync(join(bunTypes, "docs/project/license.mdx"), "utf8")
    .replace(/^---\n.*?\n---\n/s, "")
    // The tables are padded to be far wider than the page.
    .replace(/ {2,}/g, " ")
    .replace(/-{4,}/g, "---");
  return { name: "Bun", version: Bun.version, license: readManifest(bunTypes).license, text: text.trim() };
}

/** The packages that come along with one. Optional peers do not: here those only have types. */
function getDependencies(manifest: Manifest) {
  const { dependencies, optionalDependencies, peerDependencies, peerDependenciesMeta } = manifest;
  const peers = Object.keys(peerDependencies ?? {}).filter((name) => !peerDependenciesMeta?.[name]?.optional);
  return [...Object.keys({ ...dependencies, ...optionalDependencies }), ...peers];
}

/** Looks where an import would, but also finds packages that do not export their package.json. */
function findPackage(name: string, from: string): string | undefined {
  const directory = join(from, "node_modules", name);
  if (existsSync(join(directory, "package.json"))) return realpathSync(directory);
  const parent = dirname(from);
  return parent === from ? undefined : findPackage(name, parent);
}
