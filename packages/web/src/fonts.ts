import cascadiaCodeRegular from "@expo-google-fonts/cascadia-code/400Regular/CascadiaCode_400Regular.ttf";
import cascadiaCodeItalic from "@expo-google-fonts/cascadia-code/400Regular_Italic/CascadiaCode_400Regular_Italic.ttf";
import cascadiaCodeBold from "@expo-google-fonts/cascadia-code/700Bold/CascadiaCode_700Bold.ttf";
import cascadiaCodeBoldItalic from "@expo-google-fonts/cascadia-code/700Bold_Italic/CascadiaCode_700Bold_Italic.ttf";
import firaCodeRegular from "@expo-google-fonts/fira-code/400Regular/FiraCode_400Regular.ttf";
import firaCodeBold from "@expo-google-fonts/fira-code/700Bold/FiraCode_700Bold.ttf";
import firaSansRegular from "@expo-google-fonts/fira-sans/400Regular/FiraSans_400Regular.ttf";
import firaSansMedium from "@expo-google-fonts/fira-sans/500Medium/FiraSans_500Medium.ttf";
import firaSansSemiBold from "@expo-google-fonts/fira-sans/600SemiBold/FiraSans_600SemiBold.ttf";
import firaSansBold from "@expo-google-fonts/fira-sans/700Bold/FiraSans_700Bold.ttf";
import plexMonoRegular from "@expo-google-fonts/ibm-plex-mono/400Regular/IBMPlexMono_400Regular.ttf";
import plexMonoItalic from "@expo-google-fonts/ibm-plex-mono/400Regular_Italic/IBMPlexMono_400Regular_Italic.ttf";
import plexMonoBold from "@expo-google-fonts/ibm-plex-mono/700Bold/IBMPlexMono_700Bold.ttf";
import plexMonoBoldItalic from "@expo-google-fonts/ibm-plex-mono/700Bold_Italic/IBMPlexMono_700Bold_Italic.ttf";
import plexSansRegular from "@expo-google-fonts/ibm-plex-sans/400Regular/IBMPlexSans_400Regular.ttf";
import plexSansMedium from "@expo-google-fonts/ibm-plex-sans/500Medium/IBMPlexSans_500Medium.ttf";
import plexSansSemiBold from "@expo-google-fonts/ibm-plex-sans/600SemiBold/IBMPlexSans_600SemiBold.ttf";
import plexSansBold from "@expo-google-fonts/ibm-plex-sans/700Bold/IBMPlexSans_700Bold.ttf";
import jetbrainsMonoRegular from "@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf";
import jetbrainsMonoItalic from "@expo-google-fonts/jetbrains-mono/400Regular_Italic/JetBrainsMono_400Regular_Italic.ttf";
import jetbrainsMonoBold from "@expo-google-fonts/jetbrains-mono/700Bold/JetBrainsMono_700Bold.ttf";
import jetbrainsMonoBoldItalic from "@expo-google-fonts/jetbrains-mono/700Bold_Italic/JetBrainsMono_700Bold_Italic.ttf";
import notoSansRegular from "@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf";
import notoSansMedium from "@expo-google-fonts/noto-sans/500Medium/NotoSans_500Medium.ttf";
import notoSansSemiBold from "@expo-google-fonts/noto-sans/600SemiBold/NotoSans_600SemiBold.ttf";
import notoSansBold from "@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf";
import notoSansMonoRegular from "@expo-google-fonts/noto-sans-mono/400Regular/NotoSansMono_400Regular.ttf";
import notoSansMonoBold from "@expo-google-fonts/noto-sans-mono/700Bold/NotoSansMono_700Bold.ttf";
import robotoRegular from "@expo-google-fonts/roboto/400Regular/Roboto_400Regular.ttf";
import robotoMedium from "@expo-google-fonts/roboto/500Medium/Roboto_500Medium.ttf";
import robotoSemiBold from "@expo-google-fonts/roboto/600SemiBold/Roboto_600SemiBold.ttf";
import robotoBold from "@expo-google-fonts/roboto/700Bold/Roboto_700Bold.ttf";
import robotoMonoRegular from "@expo-google-fonts/roboto-mono/400Regular/RobotoMono_400Regular.ttf";
import robotoMonoItalic from "@expo-google-fonts/roboto-mono/400Regular_Italic/RobotoMono_400Regular_Italic.ttf";
import robotoMonoBold from "@expo-google-fonts/roboto-mono/700Bold/RobotoMono_700Bold.ttf";
import robotoMonoBoldItalic from "@expo-google-fonts/roboto-mono/700Bold_Italic/RobotoMono_700Bold_Italic.ttf";
import type { Preferences } from "@manualpilot/develop-server/preferences";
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
