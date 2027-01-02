import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/** Which icon a file or directory has in vscode-icons. What it goes by is in lowercase. */
export interface IconNames {
  /** By the name of the file. */
  files: Record<string, string>;
  /** By the end of the name of the file, without the dot before it. It can have others, as in "d.ts". */
  extensions: Record<string, string>;
  /** By the name of the directory. The icon of an open one has "_opened" after it. */
  directories: Record<string, string>;
  /** For icons that do not show well on a light page: the one to take there. */
  light: Record<string, string>;
}

/** What the lists in vscode-icons have for an icon. */
interface Supported {
  icon: string;
  disabled?: boolean;
  light?: boolean;
  /** These are whole names if `filename` is true. */
  extensions: string[];
  filename?: boolean;
  /** Each of these goes with each of `extensionsGlob`. */
  filenamesGlob?: string[];
  extensionsGlob?: string[];
  languages?: { knownExtensions?: string[]; knownFilenames?: string[] }[];
}

/**
 * What vscode-icons has no names for, as there it is VS Code that finds the language of a file. It also has more than
 * one language for CSS.
 */
const MORE_EXTENSIONS = {
  bat: ["cmd"],
  clojure: ["clj"],
  config: ["cfg", "conf"],
  cpp: ["cc", "cxx"],
  css: ["css"],
  docker: ["dockerfile"],
  dotenv: ["env.development", "env.example", "env.local", "env.production", "env.test"],
  elixir: ["exs"],
  fsharp: ["fsx"],
  graphql: ["gql", "graphql"],
  html: ["htm", "xhtml"],
  json: ["webmanifest"],
  perl: ["pm"],
  xml: ["xsd"],
};
const MORE_FILES = {
  docker: ["containerfile"],
  gnu: ["gnumakefile", "makefile"],
};

/**
 * The icons of vscode-icons as SVG, by name. This is for use as a macro, which runs when the server is built, as the
 * executable has no node_modules.
 */
export function collectIcons(): Record<string, string> {
  const directory = join(findVscodeIcons(), "icons");
  const files = readdirSync(directory).filter((file) => file.endsWith(".svg"));
  const icons = Object.fromEntries(
    files.map((file) => [file.slice(0, -".svg".length), readFileSync(join(directory, file), "utf8")]),
  );
  return { ...icons, file_type_redis: cutLogo(icons.folder_type_redis) };
}

/** Takes the logo out of the icon for a directory, as there is none for a file. The first shape is the directory. */
function cutLogo(icon = "") {
  return icon.replace(/viewBox="[^"]*"/, 'viewBox="9.5 10.5 22 22"').replace(/<path[^>]*>/, "");
}

/** Which of the icons is for what. This is for use as a macro too. */
export function collectIconNames(): IconNames {
  const names: IconNames = { files: {}, extensions: {}, directories: {}, light: {} };
  const addFiles = (icon: string, files: string[] = []) => {
    for (const file of files) names.files[file.toLowerCase()] = `file_type_${icon}`;
  };
  const addExtensions = (icon: string, extensions: string[] = []) => {
    // Some have the dot before them.
    for (const extension of extensions) {
      names.extensions[extension.toLowerCase().replace(/^\.+/, "")] = `file_type_${icon}`;
    }
  };
  const addLight = (type: "file" | "folder", { icon, light }: Supported) => {
    if (light) names.light[`${type}_type_${icon}`] = `${type}_type_light_${icon}`;
  };

  // As in vscode-icons, the last icon wins, and one for a language only counts if there is no other.
  const supportedFiles = readSupported("supportedExtensions");
  for (const { icon, languages = [] } of supportedFiles) {
    for (const { knownExtensions, knownFilenames } of languages) {
      addExtensions(icon, knownExtensions);
      addFiles(icon, knownFilenames);
    }
  }
  for (const [icon, extensions] of Object.entries(MORE_EXTENSIONS)) addExtensions(icon, extensions);
  for (const [icon, files] of Object.entries(MORE_FILES)) addFiles(icon, files);
  for (const supported of supportedFiles) {
    const { icon, extensions, filename, filenamesGlob = [], extensionsGlob = [] } = supported;
    const add = filename ? addFiles : addExtensions;
    add(icon, extensions);
    for (const name of filenamesGlob) {
      for (const extension of extensionsGlob) add(icon, [`${name}.${extension}`]);
    }
    addLight("file", supported);
  }
  for (const supported of readSupported("supportedFolders")) {
    for (const name of supported.extensions) {
      names.directories[name.toLowerCase()] = `folder_type_${supported.icon}`;
    }
    addLight("folder", supported);
  }
  return names;
}

/** Reads one of the lists in vscode-icons. An icon that is disabled there is an alternative to another one. */
function readSupported(list: "supportedExtensions" | "supportedFolders"): Supported[] {
  // Not an import, as its types would be checked with those of the project.
  const { extensions } = createRequire(import.meta.url)(
    join(findVscodeIcons(), "src/iconsManifest", `${list}.ts`),
  );
  const supported: Supported[] = extensions.supported;
  return supported.filter(({ disabled }) => !disabled).sort((a, b) => (a.icon < b.icon ? -1 : 1));
}

function findVscodeIcons() {
  return dirname(Bun.resolveSync("vscode-icons/package.json", import.meta.dir));
}
