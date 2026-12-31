import cascadiaCodeBold from "@manualpilot/mp-dev-fonts/cascadia-code/CascadiaCode-Bold.ttf";
import cascadiaCodeBoldItalic from "@manualpilot/mp-dev-fonts/cascadia-code/CascadiaCode-BoldItalic.ttf";
import cascadiaCodeItalic from "@manualpilot/mp-dev-fonts/cascadia-code/CascadiaCode-Italic.ttf";
import cascadiaCodeRegular from "@manualpilot/mp-dev-fonts/cascadia-code/CascadiaCode-Regular.ttf";
import firaCodeBold from "@manualpilot/mp-dev-fonts/fira-code/FiraCode-Bold.ttf";
import firaCodeRegular from "@manualpilot/mp-dev-fonts/fira-code/FiraCode-Regular.ttf";
import firaSansBold from "@manualpilot/mp-dev-fonts/fira-sans/FiraSans-Bold.ttf";
import firaSansMedium from "@manualpilot/mp-dev-fonts/fira-sans/FiraSans-Medium.ttf";
import firaSansRegular from "@manualpilot/mp-dev-fonts/fira-sans/FiraSans-Regular.ttf";
import firaSansSemiBold from "@manualpilot/mp-dev-fonts/fira-sans/FiraSans-SemiBold.ttf";
import plexMonoBold from "@manualpilot/mp-dev-fonts/ibm-plex-mono/IBMPlexMono-Bold.ttf";
import plexMonoBoldItalic from "@manualpilot/mp-dev-fonts/ibm-plex-mono/IBMPlexMono-BoldItalic.ttf";
import plexMonoItalic from "@manualpilot/mp-dev-fonts/ibm-plex-mono/IBMPlexMono-Italic.ttf";
import plexMonoRegular from "@manualpilot/mp-dev-fonts/ibm-plex-mono/IBMPlexMono-Regular.ttf";
import plexSansBold from "@manualpilot/mp-dev-fonts/ibm-plex-sans/IBMPlexSans-Bold.ttf";
import plexSansMedium from "@manualpilot/mp-dev-fonts/ibm-plex-sans/IBMPlexSans-Medium.ttf";
import plexSansRegular from "@manualpilot/mp-dev-fonts/ibm-plex-sans/IBMPlexSans-Regular.ttf";
import plexSansSemiBold from "@manualpilot/mp-dev-fonts/ibm-plex-sans/IBMPlexSans-SemiBold.ttf";
import jetbrainsMonoBold from "@manualpilot/mp-dev-fonts/jetbrains-mono/JetBrainsMono-Bold.ttf";
import jetbrainsMonoBoldItalic from "@manualpilot/mp-dev-fonts/jetbrains-mono/JetBrainsMono-BoldItalic.ttf";
import jetbrainsMonoItalic from "@manualpilot/mp-dev-fonts/jetbrains-mono/JetBrainsMono-Italic.ttf";
import jetbrainsMonoRegular from "@manualpilot/mp-dev-fonts/jetbrains-mono/JetBrainsMono-Regular.ttf";
import notoSansBold from "@manualpilot/mp-dev-fonts/noto-sans/NotoSans-Bold.ttf";
import notoSansMedium from "@manualpilot/mp-dev-fonts/noto-sans/NotoSans-Medium.ttf";
import notoSansRegular from "@manualpilot/mp-dev-fonts/noto-sans/NotoSans-Regular.ttf";
import notoSansSemiBold from "@manualpilot/mp-dev-fonts/noto-sans/NotoSans-SemiBold.ttf";
import notoSansMonoBold from "@manualpilot/mp-dev-fonts/noto-sans-mono/NotoSansMono-Bold.ttf";
import notoSansMonoRegular from "@manualpilot/mp-dev-fonts/noto-sans-mono/NotoSansMono-Regular.ttf";
import robotoBold from "@manualpilot/mp-dev-fonts/roboto/Roboto-Bold.ttf";
import robotoMedium from "@manualpilot/mp-dev-fonts/roboto/Roboto-Medium.ttf";
import robotoRegular from "@manualpilot/mp-dev-fonts/roboto/Roboto-Regular.ttf";
import robotoSemiBold from "@manualpilot/mp-dev-fonts/roboto/Roboto-SemiBold.ttf";
import robotoMonoBold from "@manualpilot/mp-dev-fonts/roboto-mono/RobotoMono-Bold.ttf";
import robotoMonoBoldItalic from "@manualpilot/mp-dev-fonts/roboto-mono/RobotoMono-BoldItalic.ttf";
import robotoMonoItalic from "@manualpilot/mp-dev-fonts/roboto-mono/RobotoMono-Italic.ttf";
import robotoMonoRegular from "@manualpilot/mp-dev-fonts/roboto-mono/RobotoMono-Regular.ttf";
import type { Preferences } from "@manualpilot/mp-dev-server/preferences";
import { useEffect, useState } from "react";

type UiFont = Preferences["font.ui"];
export type MonospaceFont = Preferences["font.editor"];

interface MonospaceFiles {
  regular: string;
  bold: string;
  /** Without these, the others are slanted. */
  italic?: string;
  boldItalic?: string;
}

interface MonospaceFontInfo {
  name: string;
  /** How wide its characters are at size 1. */
  characterWidth: number;
  files: MonospaceFiles;
}

/** The fonts for the interface, with their files by weight. */
const UI_FONTS: Record<UiFont, { name: string; files: Record<number, string> }> = {
  roboto: {
    name: "Roboto",
    files: { 400: robotoRegular, 500: robotoMedium, 600: robotoSemiBold, 700: robotoBold },
  },
  "ibm-plex": {
    name: "IBM Plex Sans",
    files: { 400: plexSansRegular, 500: plexSansMedium, 600: plexSansSemiBold, 700: plexSansBold },
  },
  fira: {
    name: "Fira Sans",
    files: { 400: firaSansRegular, 500: firaSansMedium, 600: firaSansSemiBold, 700: firaSansBold },
  },
  noto: {
    name: "Noto Sans",
    files: { 400: notoSansRegular, 500: notoSansMedium, 600: notoSansSemiBold, 700: notoSansBold },
  },
};

/** The fonts for code and terminals. */
export const MONOSPACE_FONTS: Record<MonospaceFont, MonospaceFontInfo> = {
  roboto: {
    name: "Roboto Mono",
    characterWidth: 0.6,
    files: {
      regular: robotoMonoRegular,
      bold: robotoMonoBold,
      italic: robotoMonoItalic,
      boldItalic: robotoMonoBoldItalic,
    },
  },
  "ibm-plex": {
    name: "IBM Plex Mono",
    characterWidth: 0.6,
    files: {
      regular: plexMonoRegular,
      bold: plexMonoBold,
      italic: plexMonoItalic,
      boldItalic: plexMonoBoldItalic,
    },
  },
  fira: { name: "Fira Code", characterWidth: 0.6, files: { regular: firaCodeRegular, bold: firaCodeBold } },
  noto: {
    name: "Noto Sans Mono",
    characterWidth: 0.6,
    files: { regular: notoSansMonoRegular, bold: notoSansMonoBold },
  },
  "jetbrains-mono": {
    name: "JetBrains Mono",
    characterWidth: 0.6,
    files: {
      regular: jetbrainsMonoRegular,
      bold: jetbrainsMonoBold,
      italic: jetbrainsMonoItalic,
      boldItalic: jetbrainsMonoBoldItalic,
    },
  },
  "cascadia-code": {
    name: "Cascadia Code",
    characterWidth: 0.586,
    files: {
      regular: cascadiaCodeRegular,
      bold: cascadiaCodeBold,
      italic: cascadiaCodeItalic,
      boldItalic: cascadiaCodeBoldItalic,
    },
  },
};

export const UI_FONT_OPTIONS = toOptions(UI_FONTS);
export const MONOSPACE_FONT_OPTIONS = toOptions(MONOSPACE_FONTS);

/** What the page knows of each font, by its name. The browser only gets a file once something needs it. */
const FACES = new Map<string, FontFace[]>();
for (const { name, files } of Object.values(UI_FONTS)) {
  addFaces(
    name,
    Object.entries(files).map(([weight, url]) => ({ url, weight })),
  );
}
for (const { name, files } of Object.values(MONOSPACE_FONTS)) {
  addFaces(name, [
    { url: files.regular, weight: "400" },
    { url: files.bold, weight: "700" },
    { url: files.italic, weight: "400", style: "italic" },
    { url: files.boldItalic, weight: "700", style: "italic" },
  ]);
}

function addFaces(name: string, files: { url?: string; weight: string; style?: string }[]) {
  const faces = files.flatMap(({ url, ...descriptors }) =>
    url ? new FontFace(name, `url("${url}")`, descriptors) : [],
  );
  for (const face of faces) document.fonts.add(face);
  FACES.set(name, faces);
}

function toOptions<Font extends string>(fonts: Record<Font, { name: string }>) {
  return (Object.keys(fonts) as Font[]).map((value) => ({ value, label: fonts[value].name }));
}

/** The names of the fonts for the interface: the one for most of it, and the one for what is monospace there. */
export function getUiFontNames(font: UiFont) {
  return { text: UI_FONTS[font].name, monospace: MONOSPACE_FONTS[font].name };
}

/**
 * Loads a font and then returns its name. Until then it is still the one before, or undefined at first. One that the
 * server does not send counts too, as the browser has another one for it.
 */
export function useLoadedFont(name: string | undefined) {
  const [loaded, setLoaded] = useState<string>();

  useEffect(() => {
    if (name === undefined) return;
    let isGone = false;
    Promise.allSettled(FACES.get(name)?.map((face) => face.load()) ?? []).then(() => {
      if (!isGone) setLoaded(name);
    });
    return () => {
      isGone = true;
    };
  }, [name]);

  return loaded;
}
