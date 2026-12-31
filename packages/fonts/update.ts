import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { $ } from "bun";

/** A font in fonts.json, by the name of its directory. */
interface Font {
  name: string;
  /** This is from the last update. */
  version: string;
  /** The short form, e.g. "OFL-1.1". */
  license: string;
  files: string[];
  /** Where to get it if it is not from Google Fonts. */
  release?: Release;
}

/** An archive in the latest release of a repository on GitHub. */
interface Release {
  repository: string;
  archive: string;
  /** Without this, the license in the archive is not all of it, and the one here is kept by hand. */
  licenseFile?: string;
}

interface Download {
  version: string;
  files: { name: string; content: Uint8Array }[];
}

const FONTS_FILE = join(import.meta.dir, "fonts.json");

async function get(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}

/**
 * Gets what the download button of Google Fonts does. The files in its CSS are not the same, as those only have some of
 * the characters.
 */
async function downloadFromGoogle({ name, files }: Font): Promise<Download> {
  const response = await get(`https://fonts.google.com/download/list?family=${encodeURIComponent(name)}`);
  // The first line is there to keep it from being run as a script.
  const { manifest } = JSON.parse((await response.text()).replace(/^\)\]\}'/, "")) as {
    manifest: {
      files: { filename: string; contents: string }[];
      fileRefs: { filename: string; url: string }[];
    };
  };

  const license = manifest.files.find(({ filename }) => filename === "OFL.txt")?.contents;
  if (!license) throw new Error(`${name} is not under the Open Font License anymore`);
  const urls = files.map((file) => {
    const url = manifest.fileRefs.find(({ filename }) => basename(filename) === file)?.url;
    if (!url) throw new Error(`${name} has no ${file}`);
    return url;
  });
  // For example https://fonts.gstatic.com/s/roboto/v51/….ttf
  const version = urls[0]?.match(/\/v(\d+)\//)?.[1];
  if (!version) throw new Error(`${name} has no version`);

  const fonts = files.map(async (file, index) => ({
    name: file,
    content: await (await get(urls[index] as string)).bytes(),
  }));
  const text = new TextEncoder().encode(`${license.replaceAll("\r\n", "\n").trimEnd()}\n`);
  return { version, files: [...(await Promise.all(fonts)), { name: "LICENSE", content: text }] };
}

async function downloadFromGitHub({ name, files }: Font, release: Release): Promise<Download> {
  const response = await get(`https://api.github.com/repos/${release.repository}/releases/latest`);
  const { tag_name, assets } = (await response.json()) as {
    tag_name: string;
    assets: { name: string; browser_download_url: string }[];
  };
  // For example v3.5.1 or version_2_37
  const version = tag_name.replace(/^\D+/, "").replaceAll("_", ".");
  const archive = release.archive.replace("{version}", version);
  const url = assets.find((asset) => asset.name === archive)?.browser_download_url;
  if (!url) throw new Error(`${name} ${version} has no ${archive}`);

  const directory = await mkdtemp(join(tmpdir(), "mp-dev-fonts-"));
  try {
    const path = join(directory, archive);
    await Bun.write(path, await get(url));
    // The files can be in a directory of the archive, with the version in its name.
    const extract = async (file: string) =>
      new Uint8Array(await $`unzip -p ${path} ${`*${file}`}`.arrayBuffer());
    const contents = files.map(async (file) => ({ name: file, content: await extract(file) }));
    const { licenseFile } = release;
    if (licenseFile) contents.push(extract(licenseFile).then((content) => ({ name: "LICENSE", content })));
    return { version, files: await Promise.all(contents) };
  } finally {
    await rm(directory, { recursive: true });
  }
}

const fonts: Record<string, Font> = await Bun.file(FONTS_FILE).json();

// Nothing is written before all of them are there.
const downloads = await Promise.all(
  Object.entries(fonts).map(async ([directory, font]) => {
    const { release } = font;
    const download = await (release ? downloadFromGitHub(font, release) : downloadFromGoogle(font));
    return { directory, font, download };
  }),
);

for (const { directory, font, download } of downloads) {
  for (const { name, content } of download.files) {
    await Bun.write(join(import.meta.dir, directory, name), content);
  }
  const isNew = download.version !== font.version;
  console.log(`${font.name} ${isNew ? `${font.version} -> ` : ""}${download.version}`);
  if (isNew && font.release && !font.release.licenseFile) {
    console.log(`  Check that ${directory}/LICENSE still has the licenses of all that is in it`);
  }
  font.version = download.version;
}

await Bun.write(FONTS_FILE, JSON.stringify(fonts, null, 2));
await $`bunx biome format --write ${FONTS_FILE}`.quiet();
